/**
 * Guides: local HTML pages that declare themselves a guide, whose buttons
 * put each step's request in the box of a chat beside them for the person
 * to send, and which show each step's progress
 * (`docs/architecture/guides.md`). The channels are kept free of validators
 * so the sandboxed guest preload can name them.
 */

/** The guest preload asks main, at document start, whether its page is a guide. */
export const GUIDE_BOOT_CHANNEL = "guide:boot";

/** A guide's call to main (`GuideCall`), answered with its result. */
export const GUIDE_CALL_CHANNEL = "guide:call";

/**
 * A guide's guest to main, synchronously from the click before the
 * navigation it starts: a link followed by real input (a trusted click),
 * by its address, which main then opens beside the guide.
 */
export const GUIDE_LINK_CHANNEL = "guide:link";

/** Main to a guide's guest: its steps changed (`GuideSteps`). */
export const GUIDE_STEPS_CHANNEL = "guide:steps";

/** What main answers a guide's guest at boot: the guide, or null for any other page. */
export interface GuideBoot {
  id: string;
}

export type GuideCall =
  | {
      /** One of several requests a step offers, by the page's name for it. */
      choice?: string;
      continues?: string;
      op: "start";
      step: string;
      /** The step's name as the page shows it, which the request is sent under. */
      title?: string;
      words: string;
    }
  | { done: boolean; op: "check"; step: string }
  /** Clears every step's progress, kept on this computer for `restore`. */
  | { op: "reset" }
  /** Puts back what the guide's last `reset` cleared, while nothing changed since. */
  | { op: "restore" }
  /** When the guide's progress last changed, on any computer. */
  | { op: "changedAt" }
  | { op: "steps" };

/** The longest name a page may give a step or a choice. */
export const NAME_MAX = 100;

/** The longest name a guide or a step of one is given, in a request and in the note on it. */
export const TITLE_MAX = 120;

/** The most words a step may ask with. */
const WORDS_MAX = 100_000;

const isName = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && value.length <= NAME_MAX;

/** A guide's call as its page sent it, or null for anything else. */
export function guideCallOf(value: unknown): GuideCall | null {
  if (typeof value !== "object" || value === null || !("op" in value)) {
    return null;
  }
  if (
    value.op === "steps" ||
    value.op === "reset" ||
    value.op === "restore" ||
    value.op === "changedAt"
  ) {
    return { op: value.op };
  }
  if (!("step" in value) || !isName(value.step)) {
    return null;
  }
  if (value.op === "check") {
    return {
      done: !("done" in value) || value.done !== false,
      op: "check",
      step: value.step,
    };
  }
  if (
    value.op !== "start" ||
    !("words" in value) ||
    typeof value.words !== "string" ||
    value.words.trim() === "" ||
    value.words.length > WORDS_MAX
  ) {
    return null;
  }
  const title =
    "title" in value && typeof value.title === "string"
      ? value.title.replaceAll(/\s+/g, " ").trim().slice(0, TITLE_MAX)
      : "";
  return {
    ...("choice" in value && isName(value.choice)
      ? { choice: value.choice }
      : {}),
    ...("continues" in value && isName(value.continues)
      ? { continues: value.continues }
      : {}),
    op: "start",
    step: value.step,
    ...(title === "" ? {} : { title }),
    words: value.words,
  };
}

/**
 * Where a step stands: `unsent` while its request is in a chat's box and
 * the person has not sent it, `working` while its chat runs, `waiting`
 * while the chat waits on the person, `done` once its chat finished or the
 * person marked it, `stopped` when its chat was stopped.
 */
export type GuideStepStatus =
  | "done"
  | "not-started"
  | "stopped"
  | "unsent"
  | "waiting"
  | "working";

/** Where a step, or one choice of a step, stands, and the chat it was sent to. */
export interface GuideMark {
  chat?: string;
  /**
   * Where its request came among the requests the guide's steps have sent,
   * counted from 1, once it was sent: of two, the larger was sent later.
   * A step with choices has its latest choice's.
   */
  sentOrder?: number;
  status: GuideStepStatus;
}

/** A step as its page hears it: where it stands, and each choice it was started with. */
interface GuideStep extends GuideMark {
  choices?: Record<string, GuideMark>;
}

export type GuideSteps = Record<string, GuideStep>;

/**
 * A request in a chat's box: the draft it was written into, the quote it
 * was written under, which says it is still that request while the draft
 * opens with it, and a digest of the words the page gave, which tells a
 * second press of a button from another button of the step. Kept until
 * the draft is gone: through the turn a sent one starts, so a Stop before
 * any answer, which gives the draft back, finds it waiting again.
 */
export interface GuideRequest {
  digest: string;
  draft: string;
  /**
   * The guide's file, by its path on the computer that wrote the request,
   * which the note on the message it is sent as names and reads the steps
   * from. Absent on a request kept before builds kept it.
   */
  file?: string;
  /**
   * The guide's files written into the draft's folder for it, which are
   * taken back when the request is taken out of the box: each by its name
   * there and the hash of its bytes as written, so one the person changed
   * since is left as theirs.
   */
  files?: GuideStagedFile[];
  /**
   * The message it was sent as, once it was: sent again after a Stop or
   * Undo send took it back, it is another message, counted again.
   */
  message?: string;
  quote: string;
}

/** A guide's file as it was written into a draft's folder. */
export interface GuideStagedFile {
  name: string;
  sha256: string;
}

/** What is kept of a step, or of one choice of a step. */
export interface GuideKept {
  chat?: string;
  checked?: boolean;
  request?: GuideRequest;
  /** `GuideMark.sentOrder`, kept. */
  sentOrder?: number;
}

/** What a guide keeps of each step in the synced store, keyed by the guide's id. */
export interface GuideProgress {
  steps: Record<string, GuideKept & { choices?: Record<string, GuideKept> }>;
}

/**
 * What the JSON block that makes a page a guide holds. Every local page that
 * loads is read for one on main, so the scan is one pass whatever the page
 * has: each tag is looked at once, and an unclosed one ends it.
 */
function declarationBlock(html: string): string | undefined {
  const open = /<script\b/gi;
  for (let found = open.exec(html); found; found = open.exec(html)) {
    const tagEnd = html.indexOf(">", found.index);
    if (tagEnd === -1) {
      return undefined;
    }
    const tag = html.slice(found.index, tagEnd);
    if (/\bid=["']instrument-page["']/i.test(tag)) {
      const close = /<\/script>/gi;
      close.lastIndex = tagEnd + 1;
      const end = close.exec(html);
      return end ? html.slice(tagEnd + 1, end.index) : undefined;
    }
    open.lastIndex = tagEnd + 1;
  }
  return undefined;
}

/**
 * The guide a page's HTML declares, `{"kind": "guide", "id": …}` in its
 * `instrument-page` block, or null.
 */
export function guideDeclaredIn(html: string): GuideBoot | null {
  const block = declarationBlock(html);
  if (block === undefined) {
    return null;
  }
  let declared: unknown;
  try {
    declared = JSON.parse(block);
  } catch {
    return null;
  }
  if (
    typeof declared !== "object" ||
    declared === null ||
    !("kind" in declared) ||
    declared.kind !== "guide" ||
    !("id" in declared) ||
    typeof declared.id !== "string" ||
    !/^[\w.-]{1,100}$/.test(declared.id)
  ) {
    return null;
  }
  return { id: declared.id };
}
