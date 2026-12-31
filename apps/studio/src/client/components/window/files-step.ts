import type { FileSystemView } from "@/client/components/extend/file-system-types";

import { movedBelowRoot } from "@/shared/computer-href";
import { isInside } from "@/shared/window/host-path";

/**
 * One step of a Files tab's history, as its `/files` address holds it: where
 * the folder is rooted and the folder under the root it stands in, how it is
 * laid out, what is selected and searched for in it, and the file the tab
 * shows in its place.
 */
export type FilesStep = {
  /** The file the tab shows, by where it is on the computer. */
  file?: string | undefined;
  /**
   * The file is one a link from outside named while nothing was at it, so
   * a page is drawn only once the system's downloaded mark is found not on
   * it (`isFromInternet`).
   */
  fromLink?: boolean | undefined;
  /** The page a PDF file opens at. */
  page?: number | undefined;
  /** The folder under the root, as a prefix: `Documents/Instrument/`. */
  path: string;
  /** The place in a page's file a link named, its query and fragment, which the page loads at. */
  place?: string | undefined;
  /** What the folder is searched for, as typed. */
  query?: string | undefined;
  /** `~` for the home folder, a folder's own path, or the recents or the computer. */
  root: string;
  /** What is selected, as a path under the root. */
  select?: string | undefined;
  /** A page's file shown as its text. */
  source?: boolean | undefined;
  /** The moment in seconds a video starts at. */
  time?: number | undefined;
  /** A copy a chat kept of the file, shown over it. */
  version?: string | undefined;
  /** Absent on an address that arrives at a folder directly, until `settleArrival` gives it one. */
  view?: FileSystemView | undefined;
};

/** A step with its layout settled, which every step on screen is. */
export type SettledStep = FilesStep & { view: FileSystemView };

/**
 * The layout a folder opens in when arrived at directly: its own, the one it
 * was last set to by hand, or else the last one chosen anywhere.
 */
export function arrivalView(
  own: FileSystemView | undefined,
  lastChosen: FileSystemView,
): FileSystemView {
  return own ?? lastChosen;
}

/**
 * An address as it comes in from outside the tab (a place, a new tab, a
 * typed or linked address, a step an earlier build wrote) made a step: one
 * with no layout takes the one its folder arrives in. In the columns, a
 * folder it selects in the folder it names stands in that folder, as
 * selecting it there would, so its contents show in the next column. Walking
 * never needs this, since every walk keeps the step's layout.
 */
export function settleArrival(
  step: FilesStep,
  viewOf: (root: string, path: string) => FileSystemView,
): SettledStep {
  const view = step.view ?? viewOf(step.root, step.path);
  const { select } = step;
  return view === "columns" &&
    select?.endsWith("/") &&
    parentPrefix(select) === step.path
    ? { ...step, path: select, view }
    : { ...step, view };
}

/** What the person did to the Files tab, as a change to where it stands. */
export type FilesIntent =
  /**
   * Arriving at a folder directly, from a place: everything else is left
   * behind, and the folder opens in the layout it arrives in (`arrivalView`).
   */
  | {
      path?: string;
      root: string;
      select?: string;
      type: "arrive";
      view: FileSystemView;
    }
  /**
   * Walking to a folder from the one on screen, the layout kept: a
   * double-click, up a folder.
   */
  | {
      path: string;
      /** A search to carry on with in the folder walked to. */
      query?: string | undefined;
      root?: string;
      select?: string | undefined;
      type: "walk";
    }
  /**
   * A drag rested on a folder, which opens under it in place of the step on
   * screen (`ShownStep.sprungFrom`), so the drag can go on into it: one
   * under the root, by its path, or a place of the sidebar, by its own
   * `root`.
   */
  | { path: string; root?: string; type: "spring" }
  /**
   * The selection moved: `path` is the one the keyboard is on, and `several`
   * whether more are held beside it.
   */
  | { path: null | string; several?: boolean; type: "select" }
  /**
   * Something renamed where it sits: the selection follows it to its new
   * name if it is still on it, and stays wherever a press moved it if not.
   * `host` is where it is on the computer, before and after, so the file
   * the tab shows, or one inside a folder renamed, stays open under its new
   * path.
   */
  | {
      from: string;
      host?: { from: string; to: string };
      to: string;
      type: "rename";
    }
  | { query: string; type: "search" }
  | { type: "setLayout"; view: FileSystemView }
  /**
   * Another file in the tab's place, from a link in the one it shows, a
   * step of its own; `select` is where it is under the root, when it is,
   * and `place` the place in its page a link named.
   */
  | {
      file: string;
      place?: string | undefined;
      select?: string | undefined;
      type: "openFile";
    }
  /** Another file in the tab's place in the step on screen: one the page it shows went to, whose step is the page's own, or a picture stepped to from another of its set. */
  | { file: string; select?: string | undefined; type: "followFile" }
  /** The file the tab shows, moved or renamed outside the tab: the same file at its new path, shown as it was. */
  | { file: string; select?: string | undefined; type: "fileMoved" };

/** How a change reaches the tab's history: as a step of its own, in place of the one on screen, or not at all. */
export type FilesWrite = "none" | "push" | "replace";

const STEP_KEYS = [
  "file",
  "fromLink",
  "page",
  "path",
  "place",
  "query",
  "root",
  "select",
  "source",
  "time",
  "version",
  "view",
] as const satisfies readonly (keyof FilesStep)[];

/** Whether two steps stand in the same place the same way. */
function isSameStep(a: FilesStep, b: FilesStep) {
  return STEP_KEYS.every((key) => a[key] === b[key]);
}

/** The folder a prefix sits in, as a prefix: `a/b/` and `a/b.txt` are both in `a/`. */
function parentPrefix(prefix: string) {
  return prefix.slice(0, prefix.lastIndexOf("/", prefix.length - 2) + 1);
}

/**
 * The folder on screen in the columns for a selection: a folder selected
 * alone shows its contents in the next column, so it is the one the person
 * is looking at, and anything else is in the folder that lists it.
 */
function columnsFolderOf(select: string, several = false) {
  return select.endsWith("/") && !several ? select : parentPrefix(select);
}

/**
 * The step a change leads to, and how it is written: a walk, an arrival or a
 * file opening is a step of its own, and the search, the layout and a file
 * a page followed change the step on screen. So does the
 * selection, except in the columns, where selecting a folder or something in
 * another column is standing somewhere else: a step of its own, the search
 * kept, since the folder on screen is always the step's `path` there.
 */
export function nextStep(
  step: SettledStep,
  intent: FilesIntent,
): { step: SettledStep; write: FilesWrite } {
  const [next, write] = applied(step, intent);
  return isSameStep(step, next)
    ? { step, write: "none" }
    : { step: next, write };
}

/**
 * A step with `select` selected in it. In the columns the step stands where
 * the selection opens (`columnsFolderOf`); with nothing selected it stands
 * where it was, unless what it stood in was the selection, which leaves it
 * in the folder that listed that.
 */
function selecting(
  step: SettledStep,
  select: string | undefined,
  several = false,
): SettledStep {
  if (step.view !== "columns") {
    return { ...step, select };
  }
  const path =
    select !== undefined
      ? columnsFolderOf(select, several)
      : step.select === step.path && step.path !== ""
        ? parentPrefix(step.path)
        : step.path;
  return { ...step, path, select };
}

function applied(
  step: SettledStep,
  intent: FilesIntent,
): [SettledStep, Exclude<FilesWrite, "none">] {
  const inColumns = step.view === "columns";
  switch (intent.type) {
    case "arrive":
      return [
        {
          path: intent.path ?? "",
          root: intent.root,
          select: intent.select,
          view: intent.view,
        },
        "push",
      ];
    case "walk":
      return [
        {
          ...step,
          path:
            inColumns && intent.select !== undefined
              ? columnsFolderOf(intent.select)
              : intent.path,
          query: intent.query || undefined,
          root: intent.root ?? step.root,
          select: intent.select,
        },
        "push",
      ];
    case "spring":
      // A place of the sidebar opens at its own top, in the layout on
      // screen; in the columns a folder in them opens as selecting it does,
      // beside the column it is in.
      if (intent.root !== undefined && intent.root !== step.root) {
        return [
          {
            ...step,
            path: "",
            query: undefined,
            root: intent.root,
            select: undefined,
          },
          "replace",
        ];
      }
      return [
        inColumns
          ? selecting(step, intent.path)
          : { ...step, path: intent.path, query: undefined, select: undefined },
        "replace",
      ];
    case "select": {
      // Selecting somewhere else in the columns is standing there, a step
      // of its own; letting go of the selection, a trash or a press on
      // nothing, only changes the step on screen.
      const next = selecting(step, intent.path ?? undefined, intent.several);
      return [
        next,
        next.path !== step.path && intent.path !== null ? "push" : "replace",
      ];
    }
    case "rename": {
      // A folder renamed takes what is under it along: the folder the tab
      // stands in, and what is selected in it.
      const under = (prefix: string) =>
        intent.from.endsWith("/") && prefix.startsWith(intent.from)
          ? intent.to + prefix.slice(intent.from.length)
          : prefix;
      const carried = {
        ...step,
        path: under(step.path),
        select: step.select === undefined ? undefined : under(step.select),
      };
      const next =
        step.select === intent.from ? selecting(carried, intent.to) : carried;
      const { host } = intent;
      if (!host) {
        return [next, "replace"];
      }
      const moved = (hostPath: string | undefined) =>
        hostPath !== undefined && isInside(hostPath, host.from)
          ? host.to + hostPath.slice(host.from.replace(/[/\\]$/, "").length)
          : hostPath;
      return [{ ...next, file: moved(step.file) }, "replace"];
    }
    case "search":
      return [{ ...step, query: intent.query || undefined }, "replace"];
    case "setLayout": {
      // Leaving the columns leaves the window in the folder they stood in,
      // as walking into it would: nothing selected and nothing searched.
      // Entering them stands in what is selected, as selecting it there would.
      const leavesFolder =
        inColumns && intent.view !== "columns" && step.select === step.path;
      const entersColumns =
        !inColumns && intent.view === "columns" && step.select !== undefined;
      return [
        {
          ...step,
          ...(leavesFolder ? { query: undefined, select: undefined } : {}),
          ...(entersColumns && step.select !== undefined
            ? { path: columnsFolderOf(step.select) }
            : {}),
          view: intent.view,
        },
        "replace",
      ];
    }
    case "openFile":
      return [
        {
          ...selecting(step, intent.select),
          file: intent.file,
          fromLink: undefined,
          place: intent.place,
          source: undefined,
          version: undefined,
        },
        "push",
      ];
    case "fileMoved":
      return [
        { ...selecting(step, intent.select), file: intent.file },
        "replace",
      ];
    case "followFile":
      return [
        {
          ...selecting(step, intent.select),
          file: intent.file,
          fromLink: undefined,
          place: undefined,
          source: undefined,
          version: undefined,
        },
        "replace",
      ];
  }
}

/** The step a tab stands at once `where` says its paths have moved, as `movedFilesAddress` moves its address. */
export function movedStep(
  step: SettledStep,
  where: (hostPath: string) => string,
  home: string,
): SettledStep {
  return {
    ...step,
    file: step.file === undefined ? undefined : where(step.file),
    root: where(step.root),
    ...movedBelowRoot(step, where, home),
  };
}

/**
 * What the tab shows, against what its address says. The address is the
 * one owner of where the tab stands, but the router renders each change to
 * it in a transition of its own, behind the input that caused it, which a
 * search field typed into or a selection walked by a held arrow cannot wait
 * for. So the tab shows each step it writes at once and keeps it in `sent`
 * until the address says the same.
 */
export type ShownStep = {
  /** How many times the address moved on its own: back, forward, a place. */
  arrivals: number;
  /**
   * How many files the tab has opened, which tells one from the next: a file
   * renamed or moved while it is open is still the same one.
   */
  opened: number;
  /** The address as the tab last read it. */
  routed: SettledStep;
  /** The steps written and not yet read back, oldest first. */
  sent: readonly SettledStep[];
  /**
   * Where the tab stood when a drag first opened a folder under itself,
   * while the drag is still going. The address moving on its own lets go of
   * it.
   */
  sprungFrom?: SettledStep | undefined;
  /** The step on screen. */
  step: SettledStep;
};

/** A tab showing what its address says. */
export function shownStepOf(routed: SettledStep): ShownStep {
  return { arrivals: 0, opened: 0, routed, sent: [], step: routed };
}

/**
 * A step written: shown at once, and kept until the address reads it back.
 * `isMove` is a step that only follows the file on screen to its new path.
 */
export function sentStep(
  shown: ShownStep,
  step: SettledStep,
  { isMove = false }: { isMove?: boolean } = {},
): ShownStep {
  return {
    ...shown,
    opened:
      isMove || step.file === shown.step.file ? shown.opened : shown.opened + 1,
    sent: [...shown.sent, step],
    step,
  };
}

/** A folder a drag opened: where the tab stood before the first of them is kept. */
export function sprungStep(shown: ShownStep, from: SettledStep): ShownStep {
  return { ...shown, sprungFrom: shown.sprungFrom ?? from };
}

/**
 * The drag that opened folders is over, and what to write for it. Dropped
 * into the folder it opened, the tab stays there as one step on from where
 * the drag began, so Back returns to that; anything else puts the tab back
 * where it began.
 */
export function springEnded(
  shown: ShownStep,
  dropped: boolean,
): {
  shown: ShownStep;
  writes: readonly { step: SettledStep; write: "push" | "replace" }[];
} {
  const { sprungFrom: from, step: at } = shown;
  const settled = { ...shown, sprungFrom: undefined };
  if (from === undefined || isSameStep(from, at)) {
    return { shown: settled, writes: [] };
  }
  return {
    shown: settled,
    writes: [
      { step: from, write: "replace" },
      ...(dropped ? [{ step: at, write: "push" as const }] : []),
    ],
  };
}

/**
 * The address moved. One of the steps the tab wrote coming back, the latest
 * or one behind it, changes nothing on screen; anything else is the address
 * moving on its own, which the tab follows, letting go of what it wrote.
 */
export function routedStep(shown: ShownStep, routed: SettledStep): ShownStep {
  // Read back through the latest write it matches, even when the router
  // folded several writes into no change at all, so a write already read
  // back is never taken for an echo of a later arrival.
  const echo = shown.sent.findLastIndex((sent) => isSameStep(sent, routed));
  if (echo !== -1) {
    return { ...shown, routed, sent: shown.sent.slice(echo + 1) };
  }
  if (isSameStep(shown.routed, routed)) {
    return shown;
  }
  return {
    arrivals: shown.arrivals + 1,
    opened: routed.file === shown.step.file ? shown.opened : shown.opened + 1,
    routed,
    sent: [],
    step: routed,
  };
}
