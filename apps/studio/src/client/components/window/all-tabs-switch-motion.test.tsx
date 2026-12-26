import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TAB_PICTURE, takePictures } from "./all-tabs-switch-motion";

type Box = { height: number; left: number; top: number; width: number };

/** Gives `element` a place on screen, which jsdom lays nothing out to have. */
function place(element: Element, { height, left, top, width }: Box) {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, height);
}

/** The frames asked for and not yet run. */
let frames: FrameRequestCallback[] = [];
const runFrame = async () => {
  const due = frames;
  frames = [];
  for (const each of due) {
    each(0);
  }
  // Lets what waited on an animation's end go on.
  await Promise.resolve();
  await Promise.resolve();
};

/** Every animation started, with what it was started on. */
let animations: { cancel: () => void; keyframes: unknown; on: Element }[] = [];

/**
 * A window with one tab group on screen, of `cards` as its sides' places,
 * and the menu over it with a picture beside its list for each of
 * `pictures`, taken at `natural`. Gives back the menu's holder.
 */
function draw({
  cards,
  layoutWidth,
  pictures,
}: {
  cards: Box[];
  /** The first side's width in layout px, its width on screen over the window's zoom. */
  layoutWidth?: number;
  pictures: { natural: [number, number]; tab: string }[];
}) {
  const group = document.createElement("div");
  group.setAttribute("data-group-up", "");
  for (const [at, box] of cards.entries()) {
    const side = document.createElement("div");
    side.setAttribute("data-group-side", "");
    side.setAttribute("data-tab-up", `on-screen-${at.toString()}`);
    place(side, box);
    if (at === 0) {
      Object.defineProperty(side, "offsetWidth", {
        value: layoutWidth ?? box.width,
      });
    }
    group.append(side);
  }
  const menu = document.createElement("div");
  menu.setAttribute("role", "dialog");
  menu.dataset.state = "open";
  const holder = document.createElement("div");
  for (const [at, { natural, tab }] of pictures.entries()) {
    const box = document.createElement("div");
    box.setAttribute(TAB_PICTURE, tab);
    place(box, { height: 300, left: 500 + at * 210, top: 200, width: 200 });
    const image = document.createElement("img");
    Object.defineProperties(image, {
      currentSrc: { value: `picture-of-${tab}` },
      naturalHeight: { value: natural[1] },
      naturalWidth: { value: natural[0] },
    });
    // The card shows the picture from 20px down.
    place(image, { height: 320, left: 500 + at * 210, top: 180, width: 226 });
    box.append(image);
    holder.append(box);
  }
  menu.append(holder);
  document.body.append(group, menu);
  return holder;
}

/** Where the pictures growing were sent to land, each from its area's top left, in whole px. */
const landings = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-tab-pictures-growing] img",
    ),
  ].map((image) => {
    const { height, left, top, width } = image.parentElement?.style ?? {};
    return [left, top, width, height]
      .map((each) => Math.round(Number.parseFloat(each ?? "")))
      .join(" ");
  });

/** The width of what covers the window under the pictures, and of the area they grow in. */
const widths = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-tab-pictures-growing] > *",
    ),
  ].map((each) => Number.parseFloat(each.style.width));

const ONE_SIDE = { height: 800, left: 328, top: 8, width: 904 };
const noSplit = { leftWidth: () => 0, widerBy: 0 };

describe("takePictures", () => {
  beforeEach(() => {
    frames = [];
    animations = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
      frames.push(run),
    );
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    Element.prototype.animate = function animate(
      this: Element,
      keyframes: unknown,
    ) {
      const animation = {
        cancel: vi.fn(),
        finished: Promise.resolve(),
        keyframes,
        on: this,
      };
      animations.push(animation);
      return animation as never;
    };
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it.each([
    {
      name: "a picture taken at this width on its page",
      natural: [904, 800],
      sides: [{ hasTabsRow: false, tab: "a" }],
      to: ["0 0 904 800"],
    },
    {
      name: "a picture taken wider in the middle, at the size the page shows it",
      natural: [1224, 800],
      sides: [{ hasTabsRow: false, tab: "a" }],
      to: ["-160 0 1224 800"],
    },
    {
      name: "a picture under its side's row of tabs",
      natural: [904, 760],
      sides: [{ hasTabsRow: true, tab: "a" }],
      to: ["0 40 904 760"],
    },
  ] as const)("lands $name", ({ natural, sides, to }) => {
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: [{ natural: [...natural], tab: "a" }],
    });
    expect(takePictures(holder, sides, noSplit)).toBeTypeOf("function");
    expect(landings()).toEqual(to);
  });

  it.each([
    { covered: 1168, name: "wider", natural: 1168, widerBy: 264, zoom: 1 },
    { covered: 904, name: "narrower", natural: 640, widerBy: -264, zoom: 1 },
    // On screen the window's zoom scales what the side panel takes.
    {
      covered: 1432,
      name: "wider, zoomed",
      natural: 1432,
      widerBy: 264,
      zoom: 2,
    },
  ])(
    "lands a picture in a group that comes up $name",
    ({ covered, natural, widerBy, zoom }) => {
      const holder = draw({
        cards: [ONE_SIDE],
        layoutWidth: ONE_SIDE.width / zoom,
        pictures: [{ natural: [natural, 800], tab: "a" }],
      });
      takePictures(holder, [{ hasTabsRow: false, tab: "a" }], {
        leftWidth: () => 0,
        widerBy,
      });
      expect(landings()).toEqual([`0 0 ${natural.toString()} 800`]);
      // The group on screen stays covered where the one coming up is narrower.
      expect(widths()).toEqual([covered, natural]);
    },
  );

  it("lands two sides at the widths the group gives them", () => {
    const holder = draw({
      cards: [
        { height: 800, left: 328, top: 8, width: 448 },
        { height: 800, left: 784, top: 8, width: 448 },
      ],
      pictures: [
        { natural: [536, 800], tab: "a" },
        { natural: [360, 800], tab: "b" },
      ],
    });
    const leftWidth = vi.fn(() => 536);
    takePictures(
      holder,
      [
        { hasTabsRow: false, tab: "a" },
        { hasTabsRow: false, tab: "b" },
      ],
      { leftWidth, widerBy: 0 },
    );
    // The two share what the gap between them leaves.
    expect(leftWidth).toHaveBeenCalledWith(896);
    expect(landings()).toEqual(["0 0 536 800", "544 0 360 800"]);
  });

  it.each([
    {
      name: "a side has no picture loaded",
      pictures: [{ natural: [0, 0], tab: "a" }],
      sides: [{ hasTabsRow: false, tab: "a" }],
    },
    {
      name: "the pictures are of other tabs than the switch brings up",
      pictures: [{ natural: [904, 800], tab: "a" }],
      sides: [{ hasTabsRow: false, tab: "b" }],
    },
    {
      name: "the group has a side with no picture beside the list",
      pictures: [{ natural: [904, 800], tab: "a" }],
      sides: [
        { hasTabsRow: false, tab: "a" },
        { hasTabsRow: false, tab: "b" },
      ],
    },
  ] as const)("grows nothing when $name", ({ pictures, sides }) => {
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: pictures.map(({ natural, tab }) => ({
        natural: [...natural],
        tab,
      })),
    });
    expect(takePictures(holder, sides, noSplit)).toBeUndefined();
    expect(document.querySelector("[data-tab-pictures-growing]")).toBeNull();
    expect(animations).toEqual([]);
  });

  it("grows the switch's tab alone from among the others, from where its picture lies", () => {
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: [
        { natural: [904, 800], tab: "a" },
        { natural: [904, 800], tab: "b" },
        { natural: [0, 0], tab: "c" },
      ],
    });
    takePictures(holder, [{ hasTabsRow: false, tab: "b" }], noSplit);
    expect(landings()).toEqual(["0 0 904 800"]);
    expect(animations.at(-1)?.keyframes).toEqual({
      transform: ["translate(382px, 172px) scale(0.25)", "none"],
    });
    expect(
      [...holder.children].map((box) => (box as HTMLElement).style.visibility),
    ).toEqual(["", "hidden", ""]);
  });

  it("grows nothing with reduced motion", () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: [{ natural: [904, 800], tab: "a" }],
    });
    expect(
      takePictures(holder, [{ hasTabsRow: false, tab: "a" }], noSplit),
    ).toBeUndefined();
  });

  it("grows nothing while pictures are growing already", () => {
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: [{ natural: [904, 800], tab: "a" }],
    });
    const sides = [{ hasTabsRow: false, tab: "a" }];
    expect(takePictures(holder, sides, noSplit)).toBeTypeOf("function");
    expect(takePictures(holder, sides, noSplit)).toBeUndefined();
  });

  it("runs the switch two frames on, and gives way once the tabs are on screen", async () => {
    const holder = draw({
      cards: [ONE_SIDE],
      pictures: [{ natural: [904, 800], tab: "a" }],
    });
    const menu = holder.parentElement;
    const grow = takePictures(
      holder,
      [{ hasTabsRow: false, tab: "a" }],
      noSplit,
    );
    // The menu is out of sight at once, under the pictures.
    const hidden = animations.find(({ on }) => on === menu);
    expect(hidden?.keyframes).toEqual({ opacity: 0 });
    const show = vi.fn(() => {
      // The switch leaves the menu up, and brings the tab up a frame late.
      frames.push(() => {
        const side = document.querySelector("[data-group-side]");
        const page = document.createElement("div");
        page.setAttribute("data-side-page", "");
        side?.setAttribute("data-tab-up", "a");
        side?.append(page);
      });
    });
    grow?.(show);
    await runFrame();
    expect(show).not.toHaveBeenCalled();
    await runFrame();
    expect(show).toHaveBeenCalledOnce();
    const layer = () => document.querySelector("[data-tab-pictures-growing]");
    // The pictures stay over the tab for the first frame it is on screen.
    await runFrame();
    expect(layer()).not.toBeNull();
    await runFrame();
    expect(layer()).toBeNull();
    // A menu the switch left open is shown again.
    expect(hidden?.cancel).toHaveBeenCalled();
  });
});
