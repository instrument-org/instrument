import { fileHref } from "@/shared/computer-href";
import { isWebAddress } from "@instrument-org/shared";

import { type ClosedEntry } from "@/electron-main/stores/workspace/closed-list";

/**
 * What something outside the window asks it to put up: a screen by its
 * route, from a link, a file handed to the app, which the window places
 * itself, or a new chat's draft with the words a link brought. `fromOutside`
 * marks one a link or files from outside the app asked for
 * (`markedFromOutside`), which the window brings in with a motion of its
 * own; one asked from inside the app (a link clicked in the window, a
 * notification) has none.
 */
export type AppWindowAsk =
  /** A file by its path, and the place in its page a link named (`fileHref`). */
  | { fromOutside?: true; hostPath: string; place?: string; type: "openFile" }
  /**
   * One thing by its address: a tab already showing it (`tabIdentityOf`) in
   * any group the window lists comes up and lights, and otherwise it opens
   * as a tab group of its own. A chat comes up where it is open.
   */
  | { fromOutside?: true; href: string; type: "openScreen" }
  /**
   * A new tab group with a tab at each address, in the order given, all on
   * one side with the first up: what several files, folders and pages handed
   * over together from outside open as (`outsideOpensOf`), even where a tab
   * already shows one of them. `left` and `right` are tabs a link put on
   * that side of the group, each side's first up. An address is a screen's
   * route or a web page's. With a `group`, the name of the group a link put
   * them in, they join the group with that name instead, where there is
   * one, and a group they make takes the name. `project` is the id of the
   * project a group they make is in, which also picks among groups of that
   * name the one in it.
   */
  | {
      fromOutside?: true;
      group?: string;
      hrefs: string[];
      left?: string[];
      project?: string;
      right?: string[];
      type: "openGroup";
    }
  /**
   * What a link opens where such links are listed (`outside_links`), by the
   * address of each screen or web page: one alone comes up in a tab already
   * showing it, and otherwise takes the place of the tab up in the one group
   * for links of its `project`, which is made where there is none. Several
   * all open in that group, the first as one alone does and the rest in tabs
   * behind it.
   */
  | {
      fromOutside?: true;
      hrefs: string[];
      project?: string;
      type: "openOutsideLink";
    }
  /** How many paths past its cap a link to several files left unopened, said. */
  | { count: number; type: "notOpened" }
  /**
   * A hosted page a link named that could not be opened, said by its host:
   * the host did not hand it over, or no copy could be kept in Downloads.
   */
  | { host: string; type: "pageNotOpened"; why: "noAnswer" | "notKept" }
  /**
   * A link from outside that is not one the app knows, said in fixed words:
   * it carries nothing of the link, whose text goes only to the log.
   * `unknownNoun` is whether it is in the app's scheme and leads with a noun
   * this build has no reading of, the one kind a newer build may open.
   * `shape` is the link without its words (`linkShapeOf`), for a report.
   */
  | { shape: string; type: "linkNotOpened"; unknownNoun: boolean }
  | { fromOutside?: true; project?: string; type: "newChat"; words: string }
  /**
   * A check for updates a link asked for, which the window runs as the
   * person's own (`preferences.checkForUpdates`) and follows in a toast.
   * `version` is the release the link names.
   */
  | { type: "checkForUpdates"; version?: string }
  /** New Chat pressed in a menu, for the window in front or the one it opens. */
  | { type: "openNewChat" }
  /**
   * A tab, side or group on the window's closed list, by its entry, reopened.
   * One an agent asked for outside a turn the person started (`byAgent`)
   * leaves the window on the group it shows and the keyboard where it is,
   * with whether the group it goes back into is on screen (`isOnScreen`,
   * `isGroupOnScreen`) where main knows it. One taken off another window's
   * list, whose tab group this window has (`reopenWhereGroupMoved`), comes
   * with what it held (`closed`).
   */
  | {
      byAgent?: true;
      closed?: ClosedEntry;
      entry: string;
      isOnScreen?: boolean;
      type: "reopenClosed";
    };

/**
 * The address of the tab that shows what an ask puts up, for finding the
 * window with a tab already showing it; undefined for an ask that puts up
 * several things, makes something new or only says something.
 */
export function tabHrefOfAsk(ask: AppWindowAsk): string | undefined {
  switch (ask.type) {
    case "openFile": {
      return fileHrefOfAsk(ask);
    }
    case "openOutsideLink": {
      return ask.hrefs.length === 1 ? ask.hrefs[0] : undefined;
    }
    case "openScreen": {
      return ask.href;
    }
    case "checkForUpdates":
    case "linkNotOpened":
    case "newChat":
    case "notOpened":
    case "openGroup":
    case "openNewChat":
    case "pageNotOpened":
    case "reopenClosed": {
      return undefined;
    }
  }
}

/** An ask that puts something up, marked as asked from outside the app. */
export function markedFromOutside(ask: AppWindowAsk): AppWindowAsk {
  switch (ask.type) {
    case "newChat":
    case "openFile":
    case "openGroup":
    case "openOutsideLink":
    case "openScreen": {
      return { ...ask, fromOutside: true };
    }
    case "checkForUpdates":
    case "linkNotOpened":
    case "notOpened":
    case "openNewChat":
    case "pageNotOpened":
    case "reopenClosed": {
      return ask;
    }
  }
}

/** The address of the tab an `openFile` ask puts up: the file, at the place in its page the ask names. */
function fileHrefOfAsk({
  hostPath,
  place,
}: Extract<AppWindowAsk, { type: "openFile" }>): string {
  return fileHref(hostPath, place === undefined ? {} : { place });
}

/** Whether an address is one of Files: a folder, or a file in its folder. */
const isFilesHref = (href: string) => /^\/files(?:[?#]|$)/.test(href);

/**
 * What one hand-over from outside (a link, files from the Finder or a launch)
 * asks of the window. Several files, folders and pages are one new tab
 * group, a tab each in the order given, standing where the first of them
 * stood among the asks. One alone is a screen (`openScreen`), which a tab
 * already showing it brings forward, unless the link named a group
 * (`named`, or one an `openGroup` among the asks carries), which keeps even
 * one in its group. The group is in `project` where one is given, or one an
 * `openGroup` among the asks carries. Everything else stays as it was: a
 * chat is never in the group, and comes forward where it is open.
 */
export function outsideOpensOf(
  asked: readonly AppWindowAsk[],
  named?: string,
  project?: string,
): AppWindowAsk[] {
  const groupAsks = asked.filter(
    (ask): ask is Extract<AppWindowAsk, { type: "openGroup" }> =>
      ask.type === "openGroup",
  );
  const word = named ?? groupAsks.find((ask) => ask.group !== undefined)?.group;
  const inProject =
    project ?? groupAsks.find((ask) => ask.project !== undefined)?.project;
  const sides = {
    hrefs: [] as string[],
    left: [] as string[],
    right: [] as string[],
  };
  const opens: AppWindowAsk[] = [];
  let group: Extract<AppWindowAsk, { type: "openGroup" }> | undefined;
  const intoGroup = (href: string, side: keyof typeof sides = "hrefs") => {
    if (group === undefined) {
      group = { type: "openGroup", hrefs: sides.hrefs };
      opens.push(group);
    }
    // Two asks in one hand-over may name the same address.
    if (!sides[side].includes(href)) {
      sides[side].push(href);
    }
  };
  for (const ask of asked) {
    if (ask.type === "openFile") {
      intoGroup(fileHrefOfAsk(ask));
    } else if (ask.type === "openScreen" && isFilesHref(ask.href)) {
      intoGroup(ask.href);
    } else if (ask.type === "openGroup") {
      for (const href of ask.hrefs) {
        intoGroup(href);
      }
      for (const href of ask.left ?? []) {
        intoGroup(href, "left");
      }
      for (const href of ask.right ?? []) {
        intoGroup(href, "right");
      }
    } else {
      opens.push(ask);
    }
  }
  const made: AppWindowAsk = {
    ...(word === undefined ? {} : { group: word }),
    hrefs: sides.hrefs,
    ...(sides.left.length === 0 ? {} : { left: sides.left }),
    ...(inProject === undefined ? {} : { project: inProject }),
    ...(sides.right.length === 0 ? {} : { right: sides.right }),
    type: "openGroup",
  };
  const [only, ...others] = [...sides.hrefs, ...sides.left, ...sides.right];
  // One screen alone, in no named group, comes up where a tab shows it.
  const one =
    only !== undefined &&
    others.length === 0 &&
    word === undefined &&
    !isWebAddress(only)
      ? ({ href: only, type: "openScreen" } as const)
      : undefined;
  return opens.map((ask) => (ask === group ? (one ?? made) : ask));
}

/**
 * Where asks from outside the window wait until it can take them: while its
 * page is loading, which cannot hear the command stream yet, and while
 * `isHeld` says the window is not the person's to use (setup is up). They go
 * out in order, through `deliver`, once both are past: the page asks for what
 * waited when it is up (`take`), and `release` sends what waited when the
 * hold lifts.
 */
export function createAppWindowAsks({
  deliver,
  isHeld,
}: {
  deliver: (ask: AppWindowAsk) => void;
  isHeld: () => boolean;
}) {
  let pending: AppWindowAsk[] = [];
  // Whether the window's page has taken what waited for it, and so is
  // listening for asks as they come. A window that exists is not enough: its
  // page may still be loading, or reloading.
  let isTaking = false;

  const handOver = () => {
    const asks = pending;
    pending = [];
    return asks;
  };
  const release = () => {
    if (!isTaking || isHeld()) {
      return;
    }
    for (const ask of handOver()) {
      deliver(ask);
    }
  };

  return {
    ask(ask: AppWindowAsk) {
      if (isTaking && !isHeld()) {
        deliver(ask);
        return;
      }
      pending.push(ask);
    },
    /** The window lifted its hold: what waited goes to a page listening. */
    release,
    /**
     * A page that is listening takes over from the one asks waited for, which
     * went away without ever taking them: what waited goes to it, unless held.
     */
    takeOver() {
      isTaking = true;
      release();
    },
    /** The page went away or is loading afresh, and is not listening. */
    stopTaking() {
      isTaking = false;
    },
    /** The page is up and listening: what waited for it, unless held. */
    take(): AppWindowAsk[] {
      isTaking = true;
      return isHeld() ? [] : handOver();
    },
    /** What waits, which a link from outside is let go past a few of. */
    get waiting(): readonly AppWindowAsk[] {
      return pending;
    },
  };
}
