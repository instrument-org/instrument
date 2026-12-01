import {
  SURFACE_COMMANDS,
  type SurfaceCommand,
} from "@/shared/surface-commands";
import { afterEach, describe, expect, it } from "vitest";

import {
  answerCommands,
  type CommandAnswers,
  commandsAnswered,
  commandTarget,
} from "./keyboard-place";

/**
 * What each kind of tab up registers, as its screen does in the app: a page
 * (`answerForPage`), a chat (`GroupItem`'s reload, chat find, the head's
 * bookmark), Files' list, file viewers and built-in pages.
 */
const KINDS = {
  bookmarks: { find: "filter", row: true, reload: true },
  chat: { find: "find", row: false, chatHead: true, reload: true },
  files: { find: "filter", info: true, row: true },
  html: { edit: true, find: "find", info: true, page: true, row: true },
  markdown: { find: "find", info: true, row: true },
  newTab: {},
  pdf: { find: "filter", info: true, row: true, zoom: true },
  picture: { info: true, row: true, zoom: true },
  settings: { find: "filter", row: true, reload: true },
  web: { find: "find", page: true, row: true },
} satisfies Record<
  string,
  {
    chatHead?: boolean;
    edit?: boolean;
    find?: "filter" | "find";
    info?: boolean;
    page?: boolean;
    reload?: boolean;
    row?: boolean;
    zoom?: boolean;
  }
>;

type Kind = keyof typeof KINDS;

/** Which surface answered, by the kind and side it is on. */
let answered: string[] = [];
const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  answered = [];
  document.body.innerHTML = "";
});

/** Puts a kind of tab up in a side and registers what it answers there. */
function putUp(side: HTMLElement, kind: Kind) {
  const traits: {
    chatHead?: boolean;
    edit?: boolean;
    find?: "filter" | "find";
    info?: boolean;
    page?: boolean;
    reload?: boolean;
    row?: boolean;
    zoom?: boolean;
  } = KINDS[kind];
  const name = `${kind} ${side.dataset.groupSide ?? ""}`;
  side.innerHTML = `<div class="row"><span class="star"></span></div><div class="screen"><button class="item"></button></div>`;
  const screen = side.querySelector<HTMLElement>(".screen")!;
  const star = side.querySelector<HTMLElement>(".row")!;
  const note =
    (what: string) =>
    (..._args: unknown[]) => {
      answered.push(`${what}: ${name}`);
    };
  const add = (
    element: HTMLElement,
    answers: CommandAnswers,
    extra: { wholeSide?: boolean } = {},
  ) => {
    stops.push(answerCommands({ answers, element: () => element, ...extra }));
  };
  if (traits.page) {
    add(
      screen,
      {
        ...(traits.edit ? { editPage: note("editPage") } : {}),
        printPage: note("printPage"),
        reloadPage: note("reloadPage"),
        zoom: note("zoom"),
      },
      { wholeSide: true },
    );
  }
  if (traits.reload) {
    add(screen, { reloadPage: note("reloadPage") });
  }
  if (traits.find) {
    add(screen, {
      findInPage: note("findInPage"),
      ...(traits.find === "find" ? { findAgain: note("findAgain") } : {}),
    });
  }
  if (traits.info) {
    add(screen, { fileInfo: note("fileInfo") });
  }
  if (traits.zoom) {
    add(screen, { zoom: note("zoom") });
  }
  if (traits.row || traits.chatHead) {
    add(star, { bookmarkTab: note("bookmarkTab") }, { wholeSide: true });
  }
}

/** A split of two kinds, the keyboard on `marked`, with the caret on nothing. */
function split(left: Kind, right: Kind, marked: "left" | "right") {
  document.body.innerHTML = `<div data-app-tab-active><div data-group-sides><div data-group-side="left"></div><div data-group-side="right"></div></div></div>`;
  const [leftSide, rightSide] =
    document.querySelectorAll<HTMLElement>("[data-group-side]");
  putUp(leftSide!, left);
  putUp(rightSide!, right);
  (marked === "left" ? leftSide : rightSide)!.setAttribute("data-keyboard", "");
}

function press(command: SurfaceCommand) {
  const target = commandTarget(command);
  switch (command) {
    case "findAgain": {
      target?.findAgain?.(true);
      break;
    }
    case "zoom": {
      target?.zoom?.("zoomIn");
      break;
    }
    default: {
      target?.[command]?.();
    }
  }
  return answered.splice(0).join(", ") || "nothing";
}

/** What each command reaches on a side showing that kind, the other side showing a web page. */
const EXPECTED: Record<Kind, Partial<Record<SurfaceCommand, true>>> = {
  bookmarks: { bookmarkTab: true, findInPage: true, reloadPage: true },
  chat: {
    bookmarkTab: true,
    findAgain: true,
    findInPage: true,
    reloadPage: true,
  },
  files: { bookmarkTab: true, fileInfo: true, findInPage: true },
  html: {
    bookmarkTab: true,
    editPage: true,
    fileInfo: true,
    findAgain: true,
    findInPage: true,
    printPage: true,
    reloadPage: true,
    zoom: true,
  },
  markdown: {
    bookmarkTab: true,
    fileInfo: true,
    findAgain: true,
    findInPage: true,
  },
  newTab: {},
  pdf: { bookmarkTab: true, fileInfo: true, findInPage: true, zoom: true },
  picture: { bookmarkTab: true, fileInfo: true, zoom: true },
  settings: { bookmarkTab: true, findInPage: true, reloadPage: true },
  web: {
    bookmarkTab: true,
    findAgain: true,
    findInPage: true,
    printPage: true,
    reloadPage: true,
    zoom: true,
  },
};

const cases = (Object.keys(KINDS) as Kind[]).flatMap((kind) =>
  SURFACE_COMMANDS.map((command) => [kind, command] as const),
);

describe("commandTarget", () => {
  it.each(cases)(
    "on %s, %s reaches the side with the keyboard or nothing",
    (kind, command) => {
      const want =
        EXPECTED[kind][command] === true ? `${command}: ${kind} ` : "nothing";
      // The other side shows a web page, which answers almost everything,
      // so an answer from it is never mistaken for none.
      split(kind, "web", "left");
      expect(press(command)).toBe(want.replace(/ $/, " left"));
      split("web", kind, "right");
      expect(press(command)).toBe(want.replace(/ $/, " right"));
    },
  );

  it.each(Object.keys(KINDS) as Kind[])(
    "tells the menu bar what %s answers, whatever the other side has",
    (kind) => {
      split(kind, "web", "left");
      expect(commandsAnswered().toSorted()).toEqual(
        Object.keys(EXPECTED[kind]).toSorted(),
      );
    },
  );

  it("zooms the app, not the other side's page, from a chat, Markdown or a list in a split", () => {
    for (const kind of ["chat", "markdown", "files", "settings"] as const) {
      split(kind, "web", "left");
      document
        .querySelector<HTMLElement>("[data-group-side=left] .item")!
        .focus();
      expect(press("zoom")).toBe("nothing");
    }
  });

  it("zooms a picture with the caret on it or its pane, and the app with the caret on the list beside it", () => {
    split("picture", "web", "left");
    const screen = document.querySelector<HTMLElement>(
      "[data-group-side=left] .screen",
    )!;
    screen.insertAdjacentHTML("beforebegin", `<button class="list"></button>`);
    document
      .querySelector<HTMLElement>("[data-group-side=left] .item")!
      .focus();
    expect(press("zoom")).toBe("zoom: picture left");
    document
      .querySelector<HTMLElement>("[data-group-side=left] .list")!
      .focus();
    expect(press("zoom")).toBe("nothing");
    // Focus Left Side puts the keyboard on the pane around the picture.
    const pane = document.createElement("div");
    pane.tabIndex = -1;
    screen.replaceWith(pane);
    pane.append(screen);
    pane.focus();
    expect(press("zoom")).toBe("zoom: picture left");
  });

  it("answers nothing behind a dialog with the caret in it", () => {
    split("web", "web", "left");
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div role="dialog"><button class="in-dialog"></button></div>`,
    );
    document.querySelector<HTMLElement>(".in-dialog")!.focus();
    expect(commandsAnswered()).toEqual([]);
    expect(press("printPage")).toBe("nothing");
  });

  it("puts Edit Page on the marked side's HTML file, whichever side mounted last", () => {
    split("html", "html", "left");
    expect(press("editPage")).toBe("editPage: html left");
    split("html", "html", "right");
    expect(press("editPage")).toBe("editPage: html right");
  });
});
