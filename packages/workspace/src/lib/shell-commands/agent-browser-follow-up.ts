import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import { parseAgentBrowserArgs } from "./agent-browser-args";
import { type PageCheck } from "./agent-browser-checks";
import { foldSnapshotText } from "./agent-browser-snapshot-fold";
import { type ListedTab, opensNewTab } from "./agent-browser-tab-ids";

/**
 * The page snapshot a bash call ends with when its agent-browser commands left
 * the page changed and nothing after them read it.
 *
 * Measured on real task history, a model step that only ran `snapshot` followed
 * half of all clicks and two in five navigations, each a full model round trip
 * spent asking what the previous command did. Attaching the answer saves that
 * step. The cost lands on the other half, a click followed by another click or
 * by a read, so the snapshot is `snapshot -i --delta`: one line when nothing
 * changed, and only the changed lines when the CLI finds them well short of the
 * whole page. The page comes whole at another address, with no earlier
 * `--delta` snapshot to compare with, or when much of it changed. The baseline
 * is the CLI's own, kept per tab, reset by a URL change and set by `--delta`
 * snapshots, never by a plain `snapshot -i`. Refs survive across snapshots of
 * one document, so a ref from an earlier snapshot still names the same element.
 */
export const PageAfterSchema = z.object({
  /** The subcommand that changed the page, which the note names. */
  after: z.string(),
  /**
   * The messages are ones the call's own read of the page's text left out of
   * its output, as when it went through `head`.
   */
  cut: z.boolean().optional(),
  /**
   * `messages` is the page's messages alone, after a call whose own read of
   * the page shows none of them: a `snapshot -i`, which has no text outside
   * the controls, or a read of the text whose output was `cut`.
   */
  kind: z.enum(["delta", "full", "messages", "unchanged"]),
  /** Lines of a full snapshot left out to keep the attachment bounded. */
  omittedLines: z.number().int().optional(),
  /**
   * A delta whose changed region was too long to show, given instead as the
   * controls that came, went or were renamed.
   */
  summarized: z.boolean().optional(),
  /**
   * What the page announced with this step, from its live regions (alert,
   * status, `output`, `aria-live`), one region a line. A control renaming
   * itself is all the snapshot shows of a refused sign-in, and nothing at all
   * of a save that went through; this is the sentence beside it.
   */
  said: z.string().optional(),
  /**
   * Live-region text the follow-up had no earlier reading of, so it may be
   * from before this step: shown, and said to be possibly old.
   */
  showing: z.string().optional(),
  text: z.string(),
  /** The page this is of, which the snapshot's own lines never name. */
  title: z.string().optional(),
  url: z.string().optional(),
});

export type PageAfter = z.output<typeof PageAfterSchema>;

/**
 * Where the tab a call's agent-browser commands last put a page in stands in
 * the user's window when the call ends, in the words `instrument window
 * show` uses for a tab it opened: read from the window, never changing it.
 */
export const TabPlaceSchema = z.object({
  /** The subcommand that put the page up, or `tab close`, which the line names. */
  after: z.string(),
  /** The window's words for where the tab stands (`tabPlace`). */
  place: z.string(),
  /** Whether the user can see the tab: up on its side, in the group on screen. */
  shown: z.boolean(),
  /** The tab's id, as `instrument window` takes it. */
  tab: z.string(),
});

export type TabPlace = z.output<typeof TabPlaceSchema>;

/** Reads where the tab the commands act on stands, or nothing when the window does not say. */
type ReadPlace = (
  signal: AbortSignal,
) => Promise<Omit<TabPlace, "after"> | undefined>;

/**
 * Whether a command changes which tab the next commands act in, or what it
 * shows: a navigation to another page, a new tab (`tab new` or
 * `click --new-tab`), switching to one, or
 * closing one, after which another tab is the one acted in. A reload leaves
 * the tab as it was.
 */
export function placesTab(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand === "tab") {
    const first = subArgs[1]?.value;
    return first !== undefined && first !== "list";
  }
  if (opensNewTab(args)) {
    return true;
  }
  return (
    subcommand !== undefined &&
    NAVIGATIONS.has(subcommand) &&
    subcommand !== "reload"
  );
}

/** The line a result ends with: the tab and where it stands, in the window's words. */
export function tabPlaceText({ after, place, tab }: TabPlace): string {
  return after === "tab close"
    ? `Commands now act in tab ${tab}: ${place}.`
    : `Tab ${tab} after \`${after}\`: ${place}.`;
}

/** The snapshot a follow-up takes, as the note names it for the model. */
const FOLLOW_UP_SNAPSHOT_ARGS = ["snapshot", "-i", "--delta"];

const RefChangeSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), ref: z.string() }),
  z.object({ op: z.literal("remove"), ref: z.string() }),
  z.object({
    field: z.string(),
    op: z.literal("replace"),
    ref: z.string(),
    value: z.unknown(),
  }),
]);

/** A page's snapshot, or what changed in it. */
type FollowUpSnapshot =
  | {
      /** The tree lines that came, as the page has them now. */
      added: string[];
      addedRefs: string[];
      kind: "delta";
      removedRefs: string[];
      renamed: { field: string; ref: string; value: string }[];
    }
  | { kind: "full"; text: string }
  | { kind: "unchanged" };

export const FOLLOW_UP_SNAPSHOT: PageCheck<FollowUpSnapshot> = {
  answer: z
    .object({
      snapshot: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("full"), tree: z.string() }),
        z.object({ kind: z.literal("unchanged") }),
        z.object({
          changes: z.array(RefChangeSchema),
          // Absent where too much changed to pair the lines up, and
          // `treeChange` has the one region from the first to the last.
          hunks: z.array(z.object({ added: z.array(z.string()) })).optional(),
          kind: z.literal("delta"),
          treeChange: z.object({ lines: z.array(z.string()) }),
        }),
      ]),
    })
    .transform(({ snapshot }): FollowUpSnapshot => {
      if (snapshot.kind === "unchanged") {
        return { kind: "unchanged" };
      }
      if (snapshot.kind === "full") {
        return { kind: "full", text: snapshot.tree.trimEnd() };
      }
      const { changes, hunks, treeChange } = snapshot;
      const lines = hunks?.flatMap(({ added }) => added) ?? treeChange.lines;
      return {
        added: lines.map(escapeInline),
        addedRefs: changes.flatMap((change) =>
          change.op === "add" ? change.ref : [],
        ),
        kind: "delta",
        removedRefs: changes.flatMap((change) =>
          change.op === "remove" ? change.ref : [],
        ),
        renamed: changes.flatMap((change) =>
          change.op === "replace"
            ? {
                field: change.field,
                ref: change.ref,
                value: escapeInline(
                  typeof change.value === "string"
                    ? change.value
                    : JSON.stringify(change.value ?? null),
                ),
              }
            : [],
        ),
      };
    }),
  args: ["--json", ...FOLLOW_UP_SNAPSHOT_ARGS],
  request: { action: "snapshot", delta: true, interactive: true },
};

/** A page's own text on one line, where a character that could move or reorder it shows as its code, as the CLI prints a delta. */
function escapeInline(text: string): string {
  return text.replaceAll(
    /[\p{Cc}\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/gu,
    (character) =>
      `\\u{${(character.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}}`,
  );
}

/** The snapshot with `change` made to the page's own text in it. */
export function withSnapshotText(
  snapshot: FollowUpSnapshot,
  change: (text: string) => string,
): FollowUpSnapshot {
  switch (snapshot.kind) {
    case "delta": {
      return {
        ...snapshot,
        added: snapshot.added.map(change),
        renamed: snapshot.renamed.map((each) => ({
          ...each,
          value: change(each.value),
        })),
      };
    }
    case "full": {
      return { ...snapshot, text: change(snapshot.text) };
    }
    case "unchanged": {
      return snapshot;
    }
  }
}

/**
 * Reads the page's ARIA live regions, the elements a page writes its messages
 * to for a screen reader to announce: `role` alert or status, `<output>`, and
 * `aria-live` polite or assertive. `role=log`, `marquee` and `timer` are left
 * out, since they are transcripts and clocks rather than a reply to a step.
 * So is a region with a form field in it or more than a few links and
 * buttons, which is a form or a widget a page marked live (a sign-in form, a
 * carousel) rather than a message; a region inside one is read on its own.
 *
 * Run once with `settleMs` 0 before an action, to read what the regions say
 * then, and again in the follow-up, which reports what changed between the
 * two. The first run in a document also starts a mutation observer kept on
 * the window, which stamps each region when anything in or around it changes,
 * so a message rewritten with the same words still counts as new.
 *
 * Given `settleMs`, it waits until that long after `since`, the time the
 * step began, for a region to change when the page has one and none has
 * changed since then: a save that answers once its request returns can
 * write its message after the snapshot. Pages with no live region, which is
 * most, never wait, and neither does a call that already spent that long
 * after the step.
 *
 * Returns the time the document began loading, its address without the
 * fragment, which together tell one document from the next, and, for each
 * outermost message region with visible text, that text (cut to a few
 * sentences), when the observer last saw it change, whether an earlier run
 * read it, and whether its text is what that run read.
 */
const LIVE_REGIONS_SCRIPT = `(async (since, settleMs) => {
  const SELECTOR = '[role~="alert"],[role~="status"],output,[aria-live="polite"],[aria-live="assertive"]';
  const FIELDS = 'input:not([type="hidden"]),select,textarea,[contenteditable=""],[contenteditable="true"],[role~="textbox"],[role~="searchbox"],[role~="combobox"],[role~="listbox"],[role~="slider"],[role~="spinbutton"]';
  const CONTROLS = 'a[href],button,[role~="button"],[role~="link"],[role~="checkbox"],[role~="radio"],[role~="switch"],[role~="tab"],[role~="menuitem"],[role~="option"]';
  const MAX_CONTROLS = 3;
  const key = Symbol.for("instrument.liveRegions");
  let state = window[key];
  if (!state) {
    state = { changedAt: new WeakMap(), read: new WeakMap(), wake: null };
    const stamp = (region) => { state.changedAt.set(region, Date.now()); state.wake?.(); };
    const touched = (node, within) => {
      const el = node.nodeType === 1 ? node : node.parentElement;
      if (!el) return;
      for (let at = el.closest(SELECTOR); at; at = at.parentElement?.closest(SELECTOR) ?? null) stamp(at);
      if (within) for (const inner of el.querySelectorAll(SELECTOR)) stamp(inner);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        touched(record.target, record.type === "attributes");
        for (const added of record.addedNodes) touched(added, true);
      }
    }).observe(document.documentElement, {
      attributeFilter: ["aria-hidden", "aria-live", "class", "hidden", "role", "style"],
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    Object.defineProperty(window, key, { value: state });
  }
  const isMessage = (el) => !el.querySelector(FIELDS) && el.querySelectorAll(CONTROLS).length <= MAX_CONTROLS;
  const regions = () => {
    const messages = [...document.querySelectorAll(SELECTOR)].filter(isMessage);
    const kept = new Set(messages);
    const inKept = (el) => {
      for (let at = el.parentElement?.closest(SELECTOR); at; at = at.parentElement?.closest(SELECTOR) ?? null) if (kept.has(at)) return true;
      return false;
    };
    return messages.filter((el) => !inKept(el)).map((el) => {
      const shown = (el.checkVisibility?.() ?? true) && !el.closest('[aria-hidden="true"]');
      return { el, text: shown ? el.innerText.replace(/\\s+/g, " ").trim().slice(0, 1000) : "" };
    });
  };
  const loadedAt = performance.timeOrigin;
  const url = location.origin + location.pathname + location.search;
  let found = regions();
  const quiet = found.every(({ el, text }) => (state.changedAt.get(el) ?? 0) < since && (!state.read.has(el) || state.read.get(el) === text));
  const left = since + settleMs - Date.now();
  if (left > 0 && loadedAt < since && found.length > 0 && quiet) {
    await new Promise((resolve) => {
      const giveUp = setTimeout(resolve, left);
      state.wake = () => { state.wake = null; clearTimeout(giveUp); setTimeout(resolve, 50); };
    });
    state.wake = null;
    found = regions();
  }
  const result = found.filter(({ text }) => text !== "").map(({ el, text }) => ({
    changedAt: state.changedAt.get(el) ?? null,
    read: state.read.has(el),
    same: state.read.get(el) === text,
    text,
  }));
  for (const { el, text } of found) state.read.set(el, text);
  return { loadedAt, regions: result, url };
})`;

/** Reads the live regions; see {@link LIVE_REGIONS_SCRIPT}. */
export function liveRegions({
  settleMs,
  since,
}: {
  settleMs: number;
  since: number;
}): PageCheck<LiveRegions> {
  const script = `${LIVE_REGIONS_SCRIPT}(${since}, ${settleMs})`;
  return {
    answer: z
      .object({ result: LiveRegionsSchema })
      .transform(({ result }) => result),
    args: ["--json", "eval", script],
    request: { action: "evaluate", script },
  };
}

/**
 * How long after an action began the follow-up waits for a quiet live region
 * to announce something. A save answered over loopback with no delay wrote its
 * message after the snapshot in most tries; this also covers a backend that
 * takes a few hundred milliseconds. An action on a page with a live region
 * that announces nothing pays all of it.
 */
export const LIVE_REGION_SETTLE_MS = 500;

/** How much of what the page announced is carried; it is a sentence, not a page. */
const SAID_CHAR_BUDGET = 400;

/** Below this much budget left, a further region is counted instead of cut to a stub. */
const SAID_MIN_REGION_CHARS = 40;

const LiveRegionsSchema = z.object({
  loadedAt: z.number(),
  regions: z.array(
    z.object({
      changedAt: z.number().nullable(),
      read: z.boolean(),
      same: z.boolean(),
      text: z.string(),
    }),
  ),
  url: z.string(),
});

type LiveRegions = z.output<typeof LiveRegionsSchema>;

/**
 * The document a reading of the live regions was taken in: when it began
 * loading and its address without the fragment. A navigation, or a
 * client-side route change that rewrites the address, gives another.
 */
export type PageDocument = { loadedAt: number; url: string };

/** Whether two readings were taken in the same document. */
function sameDocument(a: PageDocument, b: PageDocument): boolean {
  return a.loadedAt === b.loadedAt && a.url === b.url;
}

/**
 * What the page announced since `since`, from {@link liveRegions}'s
 * reading. Nothing when the page is another document than `before`, the one
 * the reading before the step was taken in, or one that loaded after the step
 * began: every region of a page just loaded reads as new, and that is the
 * page's furniture (a banner, a footer) rather than an answer to the step.
 * Otherwise a region counts as announced when the observer saw it change
 * after `since`, or when its text is not what the reading before the action
 * found. One the reading before never saw, with no change seen, has no
 * reading to compare against, so it is shown as text that may predate the
 * step; one that was read and has not changed is left out, since it is old
 * news. So is one `shown`, the call's output, has already.
 */
export function liveRegionText(
  live: LiveRegions,
  since: number,
  { before, shown = "" }: { before?: PageDocument; shown?: string } = {},
): { said?: string; showing?: string } {
  if (
    live.loadedAt >= since ||
    (before !== undefined && !sameDocument(before, live))
  ) {
    return {};
  }
  const said: string[] = [];
  const showing: string[] = [];
  const shownText = shown.replaceAll(/\s+/g, " ");
  for (const { changedAt, read, same, text } of live.regions) {
    if (shownText.includes(text)) {
      continue;
    }
    if ((changedAt !== null && changedAt >= since) || (read && !same)) {
      said.push(text);
    } else if (!read) {
      showing.push(text);
    }
  }
  const saidLines = withinSaidBudget(said, SAID_CHAR_BUDGET);
  const showingLines = withinSaidBudget(
    showing,
    SAID_CHAR_BUDGET - saidLines.join("\n").length,
  );
  return {
    ...(saidLines.length > 0 ? { said: saidLines.join("\n") } : {}),
    ...(showingLines.length > 0 ? { showing: showingLines.join("\n") } : {}),
  };
}

/**
 * Each message cut to what is left of `budget`, and once too little is left,
 * a count of the ones that did not fit.
 */
function withinSaidBudget(messages: readonly string[], budget: number) {
  const kept: string[] = [];
  let left = budget;
  for (const [index, message] of messages.entries()) {
    if (left < SAID_MIN_REGION_CHARS) {
      kept.push(`and ${messages.length - index} more`);
      break;
    }
    const line = clip(message, left);
    kept.push(line);
    left -= line.length + 1;
  }
  return kept;
}

/** What `snapshot -i` prints for a page with no controls in it. */
const NO_CONTROLS = "(no interactive elements)";

/**
 * Characters of a full snapshot attached before the rest is cut. About the
 * 75th percentile of the `snapshot -i` outputs in real task history: a page
 * with more controls than that gets its head and a note saying how to see the
 * rest, rather than every later step carrying the whole of it.
 */
const FULL_SNAPSHOT_CHAR_BUDGET = 10_000;

/**
 * Characters of a delta's added lines shown as the page prints them. They are
 * the lines that changed, or, where the CLI finds that too long to send, every
 * line from the first change to the last, which can be most of the page. Past
 * this the delta is told as the controls it changed.
 */
const DELTA_CHAR_BUDGET = 2000;

/** Characters of the refs a delta says left the page, before the rest are only counted. */
const GONE_CHAR_BUDGET = 400;

/** How long the follow-up snapshot may take before the call returns without it. */
const FOLLOW_UP_TIMEOUT_MS = 10_000;

const NAVIGATIONS = new Set([
  "back",
  "forward",
  "goto",
  "navigate",
  "open",
  "pushstate",
  "reload",
]);
const ACTIONS = new Set([
  "check",
  "click",
  "dblclick",
  "key",
  "press",
  "select",
  "tap",
  "uncheck",
]);
/** Semantic locators, which act on what they find when given an action. */
const LOCATORS = new Set(["find", "first", "last", "nth"]);
/** Commands that put the page in front of the model themselves. */
const READS = new Set([
  "diff",
  "eval",
  "pdf",
  "read",
  "screenshot",
  "snapshot",
]);
/** `get` reads that say nothing about the page's controls. */
const METADATA_GETS = new Set([
  "box",
  "cdp-url",
  "count",
  "styles",
  "title",
  "url",
]);

/**
 * What one agent-browser invocation does to the model's picture of the page.
 *
 * `changes` covers navigation and the actions that commonly rearrange a page.
 * Typing into a field, hovering, scrolling and waiting are left out: they
 * rarely change which controls exist, and the action that follows them usually
 * does. `reads` is anything that shows the model the page, after which a
 * snapshot would repeat what it is reading. `get url` and `get title` are not
 * reads of that kind: a model checks them after a click and then snapshots.
 * `leaves` is closing a tab: the page that comes up in its place is not one
 * the command opened or acted on.
 */
export function pageEffect(
  args: string[],
): "changes" | "leaves" | "none" | "reads" {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand === undefined) {
    return "none";
  }
  const rest = subArgs.slice(1).map(({ value }) => value);
  if (NAVIGATIONS.has(subcommand) || ACTIONS.has(subcommand)) {
    return "changes";
  }
  if (subcommand === "tab") {
    if (rest[0] === "close") {
      return "leaves";
    }
    return rest.length === 0 || rest[0] === "list" ? "none" : "changes";
  }
  if (subcommand === "dialog") {
    return rest[0] === "accept" || rest[0] === "dismiss" ? "changes" : "none";
  }
  if (LOCATORS.has(subcommand)) {
    return rest.some((arg) => ACTIONS.has(arg)) ? "changes" : "none";
  }
  if (subcommand === "get") {
    return rest[0] !== undefined && METADATA_GETS.has(rest[0])
      ? "none"
      : "reads";
  }
  return READS.has(subcommand) ? "reads" : "none";
}

/**
 * Whether a command acts on the page it is on, rather than loading another:
 * the live regions are read before it, so the follow-up can tell what it
 * changed in them, and the follow-up waits a moment for a quiet one. A
 * navigation needs neither, since its page's messages are not reported.
 */
export function readsLiveRegionsFirst(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand === undefined) {
    return false;
  }
  if (ACTIONS.has(subcommand)) {
    return true;
  }
  return (
    LOCATORS.has(subcommand) &&
    subArgs.slice(1).some(({ value }) => ACTIONS.has(value))
  );
}

/** The commands that click, type or press in the page, as a person would. */
const INPUTS = new Set([
  ...ACTIONS,
  "drag",
  "fill",
  "keyboard",
  "keydown",
  "keyup",
  "type",
  "upload",
]);

/** The commands that change what a page shows, and so its picture. */
const CHANGES_WHAT_PAGE_SHOWS = new Set([
  ...NAVIGATIONS,
  ...INPUTS,
  "scroll",
  "scrollintoview",
]);

/**
 * Whether a command changes what the page it drives shows, and so puts its
 * picture up: going somewhere, opening a tab, input, a scroll, answering a
 * dialog, or a locator given one of those. Going to a tab by its id does not
 * count: an agent names the tab it is already in ahead of a command that only
 * reads it.
 */
export function changesWhatPageShows(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand === undefined) {
    return false;
  }
  const rest = subArgs.slice(1).map(({ value }) => value);
  switch (subcommand) {
    case "dialog": {
      return rest[0] === "accept" || rest[0] === "dismiss";
    }
    case "tab": {
      return rest[0] === "new";
    }
    default: {
      return LOCATORS.has(subcommand)
        ? rest.some((arg) => CHANGES_WHAT_PAGE_SHOWS.has(arg))
        : CHANGES_WHAT_PAGE_SHOWS.has(subcommand);
    }
  }
}

/** Whether a command goes to another page: a navigation, or anything about tabs. */
export function opensAnotherPage(args: string[]): boolean {
  const { subcommand } = parseAgentBrowserArgs(args);
  return (
    subcommand !== undefined &&
    (NAVIGATIONS.has(subcommand) || subcommand === "tab")
  );
}

/**
 * Whether a command is input a person would want to watch: a click, typing,
 * a key, a pick in a form, a drag or an upload, alone or on what a locator
 * finds. Reads, scrolls, hovers and viewport changes are not.
 */
export function isInputAct(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand === undefined) {
    return false;
  }
  if (INPUTS.has(subcommand)) {
    return true;
  }
  return (
    LOCATORS.has(subcommand) &&
    subArgs.slice(1).some(({ value }) => INPUTS.has(value))
  );
}

/**
 * Whether a read puts the page's text in front of the model, its messages
 * among it. A `snapshot -i` is the controls alone, and `get value`, `attr`
 * and the like are one field.
 */
export function showsPageText(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  const rest = subArgs.slice(1).map(({ value }) => value);
  switch (subcommand) {
    case "get": {
      return rest[0] === "text" || rest[0] === "html";
    }
    case "snapshot": {
      return !rest.includes("-i") && !rest.includes("--interactive");
    }
    case undefined:
    default: {
      return subcommand !== undefined && READS.has(subcommand);
    }
  }
}

/** What one follow-up read of the page came back with. */
interface PageRead {
  /** What the page announced with the step, from {@link liveRegionText}. */
  said?: string;
  /** Live-region text with no earlier reading to compare against. */
  showing?: string;
  /** Absent where it was not asked for. */
  snapshot?: FollowUpSnapshot;
  title?: string;
  url?: string;
}

/**
 * How a follow-up reads the page: `snapshot` whether to take the snapshot,
 * the page's name and all, and `messages` whether to read what the page
 * announced, given when the first change it reports began (`since`), the
 * document the reading before it was taken in (`before`), how long after
 * `since` to wait for the page to announce (`settleMs`), and the output whose
 * messages the model has read already (`shown`).
 */
type ReadPage = (
  signal: AbortSignal,
  options: {
    messages?: {
      before?: PageDocument;
      settleMs: number;
      shown?: string;
      since: number;
    };
    snapshot: boolean;
  },
) => Promise<PageRead | undefined>;

/**
 * Whether a page-changing command acts on the page it is on, so what the page
 * announces next is its answer to it. A navigation or a tab switch puts
 * another page up, whose live regions all read as new and say nothing about
 * the step. `dialog accept` answers a dialog the page opened, which it can
 * reply to like a click.
 */
function staysOnPage(args: string[]): boolean {
  return (
    readsLiveRegionsFirst(args) ||
    parseAgentBrowserArgs(args).subcommand === "dialog"
  );
}

/**
 * A command of the call that failed: what was run, from its subcommand on,
 * and the first line of what it printed about it.
 */
export const BrowserFailureSchema = z.object({
  command: z.string(),
  error: z.string(),
});

export type BrowserFailure = z.output<typeof BrowserFailureSchema>;

/** The most failures a call names, the earliest first; past that it counts them. */
const MAX_BROWSER_FAILURES = 3;

/** The most lines a call ends with of what its commands had to say; a looping script's further ones are dropped. */
const MAX_BROWSER_NEWS = 8;

/** Longest a failed command is quoted, so a `fill` with a page of text stays a line. */
const FAILED_COMMAND_CHARS = 80;

/**
 * The line a failed agent-browser command printed to say why: the first that
 * is not blank, from stderr, or from stdout when stderr has none, without the
 * CLI's `✗` mark.
 */
export function failureLine(stderr: string, stdout: string): string {
  const first = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "");
  return (first(stderr) ?? first(stdout) ?? "").replace(/^✗\s*/u, "").trim();
}

/**
 * One bash call's record of whether the page still needs showing. Each
 * successful command that changes the page replaces what is pending with a way
 * to snapshot it; each read clears it, and so does closing a tab; everything
 * else leaves it alone, so the last change wins and a chain ending in a read
 * attaches nothing.
 */
export class BrowserFollowUp {
  /** The call's failed commands, the earliest first, up to {@link MAX_BROWSER_FAILURES}. */
  #failures: BrowserFailure[] = [];

  /** How many commands failed past the ones kept. */
  #moreFailures = 0;

  /** What the call's commands ended their output with, or would have for a script, in order. */
  #news: string[] = [];

  /** Whether a script of the call ran a command, which no command list shows. */
  scripted = false;

  /**
   * Whether the call ran a command past printing a local file
   * (`printsLocalFile`), the kind the browser guide is for.
   */
  wantsGuide = false;

  /**
   * Keeps a line a command ends its output with (who else used the tab, a
   * popup the page opened) for the end of the call, where the call's output
   * may not show it.
   */
  noteNews(line: string) {
    const news = line.trimEnd();
    if (!this.#news.includes(news)) {
      this.#news.push(news);
    }
  }

  /** What the last read of the page went ahead without, where it did. */
  #stillLoading: string | undefined;

  /** Keeps the line saying what a read of the page went ahead without, or that the latest read lacked nothing. */
  noteStillLoading(line: string | undefined) {
    this.#stillLoading = line?.trimEnd();
  }

  /**
   * The kept lines that `output`, the call's as the model reads it, does not
   * show in full, as when the command's output went to `/dev/null`. Once.
   */
  takeNews(output: string): string[] {
    const unshown = this.#news
      .filter((line) => !output.includes(line))
      .slice(0, MAX_BROWSER_NEWS);
    const news =
      this.#stillLoading === undefined
        ? unshown
        : [...unshown, this.#stillLoading];
    this.#news = [];
    this.#stillLoading = undefined;
    return news;
  }

  /** The last change since the page was last read, which the snapshot is after. */
  #pending: { after: string; read: ReadPage } | undefined;

  /** The last command that put a page in a tab, whose tab the result places. */
  #placing: { after: string; read: ReadPlace } | undefined;

  /**
   * The in-page actions since the page's text was last read, from the first
   * one in the current document: when it began, and the document the reading
   * before it was taken in. A `snapshot -i` reads the controls and none of
   * the text, so it ends what is pending above and not this: the page's
   * messages are still unseen. A read of the text marks it `textRead`: the
   * messages are seen only if the call's output has them, which a filter
   * (`head`, `rg`) can leave out. A navigation ends it, since nothing it
   * announced is an answer to it.
   */
  #unread:
    | {
        after: string;
        before?: PageDocument;
        read: ReadPage;
        settles: boolean;
        since: number;
        textRead: boolean;
      }
    | undefined;

  note({
    args,
    before,
    exitCode,
    place,
    read,
    startedAt,
  }: {
    args: string[];
    /** The document the live regions were read in before the command, when they were. */
    before?: PageDocument;
    exitCode: number;
    /** Reads where the command's tab stands; absent for a browser that is not the window's. */
    place?: ReadPlace;
    read: ReadPage;
    /** When the command began, in epoch milliseconds. */
    startedAt: number;
  }) {
    if (place !== undefined && exitCode === 0 && placesTab(args)) {
      const { subArgs, subcommand = "" } = parseAgentBrowserArgs(args);
      this.#placing = {
        after:
          subcommand === "tab" &&
          (subArgs[1]?.value === "new" || subArgs[1]?.value === "close")
            ? `tab ${subArgs[1].value}`
            : opensNewTab(args)
              ? "click --new-tab"
              : subcommand,
        read: place,
      };
    }
    const effect = pageEffect(args);
    if (effect === "reads") {
      this.#pending = undefined;
      if (this.#unread !== undefined && showsPageText(args)) {
        this.#unread = { ...this.#unread, textRead: true };
      }
    } else if (effect === "leaves" && exitCode === 0) {
      // A page changed earlier in the call would be read off the tab now in
      // front, and named as the page after that change.
      this.clear();
    } else if (effect === "changes" && exitCode === 0) {
      const { subcommand = "" } = parseAgentBrowserArgs(args);
      this.#pending = { after: subcommand, read };
      if (!staysOnPage(args)) {
        this.#unread = undefined;
        return;
      }
      // From the first change since: what the page announced after an
      // earlier click in the same call is news too, unless that click loaded
      // the document this one acts on.
      const earlier = this.#unread;
      const continues =
        earlier !== undefined &&
        !earlier.textRead &&
        (before === undefined ||
          (before.loadedAt < earlier.since &&
            (earlier.before === undefined ||
              sameDocument(before, earlier.before))));
      const baseline = continues ? (earlier.before ?? before) : before;
      this.#unread = {
        after: subcommand,
        read,
        settles: readsLiveRegionsFirst(args),
        since: continues ? earlier.since : startedAt,
        textRead: false,
        ...(baseline ? { before: baseline } : {}),
      };
    }
  }

  /**
   * Drops what is pending: the tab it was in closed. Where that was the
   * session's last, a read would have agent-browser open a blank one.
   */
  clear() {
    this.#pending = undefined;
    this.#unread = undefined;
  }

  /** Records a command that failed, by what it said about it ({@link failureLine}). */
  noteFailure(args: string[], error: string) {
    if (error === "") {
      return;
    }
    if (this.#failures.length >= MAX_BROWSER_FAILURES) {
      this.#moreFailures += 1;
      return;
    }
    const command = parseAgentBrowserArgs(args)
      .subArgs.map(({ value }) => value)
      .join(" ");
    this.#failures.push({
      command:
        command.length > FAILED_COMMAND_CHARS
          ? `${command.slice(0, FAILED_COMMAND_CHARS)}…`
          : command,
      error,
    });
  }

  /**
   * The call's failed commands whose error its output does not show, as when
   * the command's output went to `/dev/null`, and how many more failed past
   * the ones kept. Once.
   */
  takeFailures(output: string): { failed: BrowserFailure[]; more: number } {
    const failed = this.#failures.filter(
      ({ error }) => !output.includes(error),
    );
    const more = this.#moreFailures;
    this.#failures = [];
    this.#moreFailures = 0;
    return { failed, more: failed.length > 0 ? more : 0 };
  }

  /**
   * The snapshots the call's own `snapshot` commands printed that have a
   * closed select to fold, each as printed and as folded.
   */
  #ownSnapshots: { folded: string; printed: string }[] = [];

  /**
   * Records what a `snapshot` command of the agent's own printed, for
   * {@link foldOwnSnapshots}. One asked for as `--json` is left out, as is
   * one the fold leaves as it is: a snapshot without `-i`, whose lines of
   * page text have no ref, a delta, and a page with no closed select.
   */
  noteOwnSnapshot(args: string[], stdout: string) {
    if (
      parseAgentBrowserArgs(args).subcommand !== "snapshot" ||
      args.some((arg) => arg === "--json" || arg.startsWith("--json="))
    ) {
      return;
    }
    const printed = stdout.replace(/\n+$/, "");
    const folded = foldSnapshotText(printed);
    if (folded !== printed) {
      this.#ownSnapshots.push({ folded, printed });
    }
  }

  /**
   * The call's output with each of its own snapshots that is in it whole, as
   * the CLI printed it, folded ({@link foldSnapshotText}). The command's own
   * output is never changed, so a pipe, a file or a variable it went to has
   * the CLI's text, and so does the call's output when what read it printed
   * something else (`rg`, `head`, `jq`). Once.
   */
  foldOwnSnapshots(output: string): string {
    const snapshots = this.#ownSnapshots;
    this.#ownSnapshots = [];
    return snapshots.reduce(
      (text, { folded, printed }) => text.replaceAll(printed, () => folded),
      output,
    );
  }

  #screenshot: string | undefined;

  /**
   * A screenshot one of the call's commands wrote, by where it is on the
   * host. The last one wins: a call that takes several is shown the newest,
   * which keeps what one call adds to the context to a single image.
   */
  noteScreenshot(hostPath: string) {
    this.#screenshot = hostPath;
  }

  /** The screenshot to show the model, once. */
  takeScreenshot(): string | undefined {
    const screenshot = this.#screenshot;
    this.#screenshot = undefined;
    return screenshot;
  }

  /**
   * Where the tab the call last put a page in stands now, once. Read even
   * when the call read the page itself, since no read of the page says
   * whether the user sees its tab.
   */
  async takePlace(signal: AbortSignal): Promise<TabPlace | undefined> {
    const placing = this.#placing;
    this.#placing = undefined;
    if (placing === undefined) {
      return undefined;
    }
    try {
      const place = await placing.read(
        AbortSignal.any([signal, AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS)]),
      );
      return place && { after: placing.after, ...place };
    } catch {
      return undefined;
    }
  }

  /**
   * Read the page if it is still pending, once: the snapshot and the page's
   * messages, or the messages alone when the call read the page itself and
   * `output`, the call's as the model reads it, does not show them.
   */
  async take(
    signal: AbortSignal,
    output: string,
  ): Promise<PageAfter | undefined> {
    const pending = this.#pending;
    const unread = this.#unread;
    this.#pending = undefined;
    this.#unread = undefined;
    const last = pending ?? unread;
    if (last === undefined) {
      return undefined;
    }
    try {
      const page = await last.read(
        AbortSignal.any([signal, AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS)]),
        {
          ...(unread === undefined
            ? {}
            : {
                messages: {
                  ...(unread.before ? { before: unread.before } : {}),
                  settleMs: unread.settles ? LIVE_REGION_SETTLE_MS : 0,
                  ...(unread.textRead ? { shown: output } : {}),
                  since: unread.since,
                },
              }),
          snapshot: pending !== undefined,
        },
      );
      if (page === undefined) {
        return undefined;
      }
      if (pending === undefined) {
        return page.said === undefined && page.showing === undefined
          ? undefined
          : {
              after: last.after,
              ...(unread?.textRead ? { cut: true } : {}),
              kind: "messages",
              text: "",
              ...(page.said === undefined ? {} : { said: page.said }),
              ...(page.showing === undefined ? {} : { showing: page.showing }),
            };
      }
      const parsed =
        page.snapshot && pageAfterSnapshot(page.snapshot, pending.after);
      return parsed === undefined
        ? undefined
        : {
            ...parsed,
            ...(page.said === undefined ? {} : { said: page.said }),
            ...(page.showing === undefined ? {} : { showing: page.showing }),
            ...(page.title === undefined ? {} : { title: page.title }),
            ...(page.url === undefined ? {} : { url: page.url }),
          };
    } catch {
      // The command the model ran already succeeded; a page that could not be
      // read leaves it to read one itself, as it would have anyway.
      return undefined;
    }
  }
}

const storage = new AsyncLocalStorage<BrowserFollowUp>();

/**
 * Run a bash call with a follow-up its agent-browser commands report to.
 * Async-context-scoped, like the output sink, so the command finds it on
 * whichever thread the interpreter calls it from.
 */
export function withBrowserFollowUp<T>(
  followUp: BrowserFollowUp,
  run: () => Promise<T>,
): Promise<T> {
  return storage.run(followUp, run);
}

export function currentBrowserFollowUp(): BrowserFollowUp | undefined {
  return storage.getStore();
}

const scriptCalls = new AsyncLocalStorage<true>();

/**
 * Runs one command a script asked for. The script reads the command's own
 * output, so what the command would add for the model is kept for the end
 * of the bash call instead ({@link BrowserFollowUp.noteNews}).
 */
export function asScriptCall<T>(run: () => Promise<T>): Promise<T> {
  const followUp = currentBrowserFollowUp();
  if (followUp) {
    followUp.scripted = true;
  }
  return scriptCalls.run(true, run);
}

/** Whether the command running was asked for by a script. */
export function isScriptCall(): boolean {
  return scriptCalls.getStore() === true;
}

// The CLI's own line for a screenshot it wrote (`--if-changed` prints another
// for one it skipped), colored only on a terminal, which this never is.
const SCREENSHOT_SAVED = /Screenshot saved to (.+)$/m;

/** Where a `screenshot` command's output says it wrote the image. */
export function savedScreenshotPath(stdout: string): string | undefined {
  return SCREENSHOT_SAVED.exec(stdout)?.[1]?.trim() || undefined;
}

/**
 * The shape the note renders for a snapshot, or nothing for a page with no
 * controls.
 *
 * Of a delta only the added tree lines and the removed refs are kept, the
 * removed refs first, since they are ours to state and the element names in the
 * tree lines are the page's text. A full one has the options of each closed
 * select folded into a line ({@link foldSnapshotText}).
 */
export function pageAfterSnapshot(
  snapshot: FollowUpSnapshot,
  after: string,
): PageAfter | undefined {
  if (snapshot.kind === "unchanged") {
    return { after, kind: "unchanged", text: "" };
  }
  if (snapshot.kind === "delta") {
    const { added, addedRefs, removedRefs, renamed } = snapshot;
    const goneShown = withinBudget(removedRefs, GONE_CHAR_BUDGET);
    const gone =
      removedRefs.length > 0
        ? [
            `No longer on the page: ${goneShown.join(", ")}${removedRefs.length > goneShown.length ? `, and ${removedRefs.length - goneShown.length} more` : ""}`,
          ]
        : [];
    if (added.join("\n").length <= DELTA_CHAR_BUDGET) {
      return { after, kind: "delta", text: [...gone, ...added].join("\n") };
    }
    const newRefs = new Set(addedRefs);
    const changed = [
      ...renamed.map(
        ({ field, ref, value }) =>
          `- ${ref} ${field} is now ${value === "" ? "empty" : JSON.stringify(value)}`,
      ),
      ...added
        .filter((line) => {
          const ref = LINE_REF.exec(line)?.[1];
          return ref !== undefined && newRefs.has(`@${ref}`);
        })
        .map((line) => line.trimStart()),
    ];
    const kept = withinBudget(changed, DELTA_CHAR_BUDGET);
    return {
      after,
      kind: "delta",
      ...(changed.length > kept.length
        ? { omittedLines: changed.length - kept.length }
        : {}),
      summarized: true,
      text: [...gone, ...kept].join("\n"),
    };
  }
  // Most often a page caught before it loaded. Shown as the page after the
  // change, it reads as a dead end; left out, the model looks for itself.
  if (["", NO_CONTROLS].includes(snapshot.text.trim())) {
    return undefined;
  }
  // Folded ahead of the cut, so the lines a closed select's options took go
  // to the controls after it.
  const lines = foldSnapshotText(snapshot.text).split("\n");
  const kept = withinBudget(lines, FULL_SNAPSHOT_CHAR_BUDGET);
  const omittedLines = lines.length - kept.length;
  return {
    after,
    kind: "full",
    ...(omittedLines > 0 ? { omittedLines } : {}),
    text: kept.join("\n"),
  };
}

/** The leading lines that fit in `budget` characters. */
function withinBudget(lines: readonly string[], budget: number): string[] {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > budget) {
      break;
    }
    kept.push(line);
    used += line.length + 1;
  }
  return kept;
}

/** The ref in a control's own brackets, past a name that may hold brackets too. */
const LINE_REF = /^ *- [A-Za-z]+(?: "(?:[^"\\]|\\.)*")? \[[^\]]*\bref=(e\d+)\]/;

/**
 * The attachment as the model reads it: what it is, that it replaces the
 * snapshot the model would otherwise take next, and the page.
 */
export function pageAfterText(page: PageAfter): string {
  const source = `\`agent-browser ${FOLLOW_UP_SNAPSHOT_ARGS.join(" ")}\``;
  const where = pageName(page);
  const head = `Page after \`${page.after}\`${where === undefined ? "" : ` on ${where}`} (${source}, run for you)`;
  // Ahead of the controls, since it is the page's answer to what was just
  // done and the controls are what is left to do next.
  const said = [
    ...messageLines(
      ["The page's own message", "The page's own messages"],
      page.said,
    ),
    ...messageLines(
      [
        "The page's status text, which may be from before this step",
        "The page's status texts, which may be from before this step",
      ],
      page.showing,
    ),
  ];
  switch (page.kind) {
    case "messages": {
      return [
        page.cut
          ? `Messages on the page after \`${page.after}\` that the output above leaves out (its live regions, read for you):`
          : `Messages on the page after \`${page.after}\` (its live regions, read for you, since \`snapshot -i\` leaves out text):`,
        ...said,
      ].join("\n");
    }
    case "unchanged": {
      return [
        `${head}: no interactive element changed since the page's last snapshot. Text outside the controls is compared only where the page announces it (below, when it did); read the rest with \`get text\` if the action should have changed it.`,
        ...said,
      ].join("\n");
    }
    case "delta": {
      if (page.summarized) {
        const omitted =
          page.omittedLines === undefined
            ? ""
            : `\n${page.omittedLines} more changed controls are not shown.`;
        return [
          `${head}: much of the page changed since its last snapshot, so below are only the controls added, removed or renamed. A control's state (checked, expanded, its value) is not compared here. Run \`agent-browser snapshot -i\` for the page as it is now, or add \`-s <selector>\` for one region.`,
          ...said,
          (page.text || "No control was added, removed or renamed.") + omitted,
        ].join("\n");
      }
      return [
        `${head}: only what changed since the page's last snapshot is below, and every other element and ref is as it was. If you no longer have that snapshot, run \`agent-browser snapshot -i\`.`,
        ...said,
        page.text ||
          "Its structure changed, but no element was added or removed.",
      ].join("\n");
    }
    case "full": {
      const omitted =
        page.omittedLines === undefined
          ? ""
          : `\n${page.omittedLines} more lines are not shown. Run \`agent-browser snapshot -i\` for all of them, or add \`-s <selector>\` for one region.`;
      return [
        `${head}. Act on these refs directly instead of taking another snapshot; run one only for what this leaves out (\`snapshot -i --urls\` for link addresses). It lists headings and controls, never the page's text, so missing text is no sign the page is still filling in: \`agent-browser get text body\` reads it with no wait first, and the result names anything still loading.`,
        ...said,
        page.text + omitted,
      ].join("\n");
    }
  }
}

/**
 * The title and address of the tab the commands are acting on. Nothing for a
 * tab that reports neither: the attachment is worth having without them.
 */
export function activeTab(tabs: readonly ListedTab[]): {
  title?: string;
  url?: string;
} {
  const active = tabs.find((tab) => tab.active) ?? tabs[0];
  const title = active?.title?.trim();
  return {
    ...(title ? { title } : {}),
    ...(active?.url ? { url: active.url } : {}),
  };
}

/**
 * The page's messages under a label: one on the label's line, several as a
 * list below the plural one.
 */
function messageLines(
  [one, several]: [string, string],
  messages: string | undefined,
): string[] {
  const lines = messages?.split("\n") ?? [];
  if (lines.length <= 1) {
    return lines.map((line) => `${one}: ${line}`);
  }
  return [`${several}:`, ...lines.map((line) => `- ${line}`)];
}

/** One message, on one line and cut to `budget` characters. */
function clip(text: string, budget: number): string {
  const oneLine = text.replaceAll(/\s*\n\s*/g, " ").trim();
  return oneLine.length > budget ? `${oneLine.slice(0, budget)}…` : oneLine;
}

/**
 * The page the attachment is of, named the way a person would: its title and
 * its address, or whichever of the two came back. Nothing where neither did,
 * and then the attachment says what it said before any of this, since a line
 * naming no page is worse than a line that does not mention one.
 */
function pageName(page: PageAfter): string | undefined {
  const title = page.title?.trim();
  if (page.url === undefined) {
    return title ? `“${title}”` : undefined;
  }
  return title ? `“${title}”, ${page.url}` : page.url;
}
