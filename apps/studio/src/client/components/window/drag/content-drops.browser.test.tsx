import { renderInBrowser } from "@/tests/render-browser";
import { createStore } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { trackSelfFileDrag } from "@/client/lib/self-file-drag";

import { seedWindowTabsAtom } from "../window-tabs";
import { useContentDrag } from "./content-drag";
import { currentDrag, type DropTarget, useDropTarget } from "./session";
import { type Landing } from "./types";
import { useSystemDrags } from "./use-drag-system";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { dragged: { call: () => Promise.resolve({ files: null }) } },
    utils: { prepareDrag: { call: () => Promise.resolve() } },
  }),
}));

const LINK = {
  kind: "link",
  title: "Example",
  url: "https://example.com/",
} as const;

/** Over the page's rect, the window's target answers as a side's page does over a site or over its own ground. */
const PAGE = { height: 300, left: 200, top: 100, width: 400 };

function Window({
  answer,
  link = LINK,
  onLand,
  tab,
}: {
  answer: Landing | "native";
  link?: { kind: "link"; title: string; url: string };
  onLand: (url: string, landing: Landing) => void;
  /** The tab whose address field the link is dragged from. */
  tab?: string;
}) {
  useSystemDrags();
  useDropTarget({
    land: (held, landing) => {
      onLand(
        held.kind === "link"
          ? held.url
          : held.kind === "tab"
            ? `tab:${held.id}`
            : "",
        landing,
      );
    },
    landingAt: () => answer,
    rect: () => PAGE,
  } satisfies DropTarget);
  const dragProps = useContentDrag(link, tab === undefined ? {} : { tab });
  return (
    <>
      <div
        {...dragProps}
        style={{ height: 30, left: 10, position: "fixed", top: 10, width: 120 }}
      >
        {link.title}
      </div>
      <iframe
        style={{
          border: 0,
          height: PAGE.height,
          left: PAGE.left,
          position: "fixed",
          top: PAGE.top,
          width: PAGE.width,
        }}
        title="page"
      />
    </>
  );
}

/** A page in a frame of its own, as a guest is, that takes a link dropped on it and says which. */
function pageTakingDrops(frame: HTMLIFrameElement) {
  const inside = frame.contentDocument;
  if (!inside) {
    throw new Error("no page");
  }
  inside.body.style.cssText = "margin:0;height:100vh";
  const dropped: string[] = [];
  inside.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  inside.addEventListener("drop", (event) => {
    event.preventDefault();
    dropped.push(event.dataTransfer?.getData("text/uri-list") ?? "");
  });
  return dropped;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it("lets a page take content let go on it where no window target claims it", async () => {
  const onLand = vi.fn();
  const screen = await renderInBrowser(
    <Window answer="native" onLand={onLand} />,
  );
  const frame = screen.container.ownerDocument.querySelector("iframe");
  if (!frame) {
    throw new Error("no frame");
  }
  const dropped = pageTakingDrops(frame);

  await userEvent.dragAndDrop(
    screen.getByText("Example"),
    screen.getByTitle("page"),
  );

  expect(dropped).toEqual([LINK.url]);
  expect(onLand).not.toHaveBeenCalled();
  expect(currentDrag()).toBeUndefined();
});

it("lands this app's own link where a window target claims it, known by its address", async () => {
  const onLand = vi.fn();
  const side: Landing = {
    group: "group",
    kind: "side",
    lit: PAGE,
    side: 0,
    split: false,
  };
  const screen = await renderInBrowser(
    <Window answer={side} onLand={onLand} />,
  );
  const frame = screen.container.ownerDocument.querySelector("iframe");
  if (!frame) {
    throw new Error("no frame");
  }
  const dropped = pageTakingDrops(frame);
  // The window's own ground over the page, as the margin at a page's end is.
  const ground = document.createElement("div");
  ground.textContent = "ground";
  Object.assign(ground.style, {
    height: `${String(PAGE.height)}px`,
    left: `${String(PAGE.left)}px`,
    position: "fixed",
    top: `${String(PAGE.top)}px`,
    width: `${String(PAGE.width)}px`,
  });
  document.body.append(ground);

  await userEvent.dragAndDrop(
    screen.getByText("Example"),
    screen.getByText("ground"),
  );

  expect(onLand).toHaveBeenCalledWith(LINK.url, side);
  expect(dropped).toEqual([]);
});

it("lands nothing for an address that names nothing a tab shows, as a picture of the app's own does", async () => {
  const onLand = vi.fn();
  const side: Landing = {
    group: "group",
    kind: "side",
    lit: PAGE,
    side: 0,
    split: false,
  };
  const screen = await renderInBrowser(
    <Window
      answer={side}
      link={{
        kind: "link",
        title: "Icon",
        url: "instrument://site-icon/example.com?theme=light",
      }}
      onLand={onLand}
    />,
  );
  const ground = document.createElement("div");
  ground.textContent = "ground";
  Object.assign(ground.style, {
    height: `${String(PAGE.height)}px`,
    left: `${String(PAGE.left)}px`,
    position: "fixed",
    top: `${String(PAGE.top)}px`,
    width: `${String(PAGE.width)}px`,
  });
  document.body.append(ground);

  await userEvent.dragAndDrop(
    screen.getByText("Icon"),
    screen.getByText("ground"),
  );

  expect(onLand).not.toHaveBeenCalled();
  expect(currentDrag()).toBeUndefined();
});

it("moves the tab whose address field a link was dragged from, rather than opening it again", async () => {
  const onLand = vi.fn();
  const side: Landing = {
    group: "group",
    kind: "side",
    lit: PAGE,
    side: 0,
    split: false,
  };
  const store = createStore();
  store.set(seedWindowTabsAtom, {
    activeByGroup: { group: "tab-2" },
    groups: {},
    tabs: [
      { group: "group", href: "/chats", id: "tab-1", kind: "screen" },
      { group: "group", href: "/chats", id: "tab-2", kind: "screen", side: 1 },
    ],
  });
  const screen = await renderInBrowser(
    <Window answer={side} onLand={onLand} tab="tab-2" />,
    { store },
  );
  const ground = document.createElement("div");
  ground.textContent = "ground";
  Object.assign(ground.style, {
    height: `${String(PAGE.height)}px`,
    left: `${String(PAGE.left)}px`,
    position: "fixed",
    top: `${String(PAGE.top)}px`,
    width: `${String(PAGE.width)}px`,
  });
  document.body.append(ground);

  await userEvent.dragAndDrop(
    screen.getByText("Example"),
    screen.getByText("ground"),
  );

  expect(onLand).toHaveBeenCalledWith("tab:tab-2", side);
});

it("ends the drag at once when a drag this window started is canceled, and the next one starts fresh", async () => {
  const screen = await renderInBrowser(
    <Window answer="native" onLand={vi.fn()} />,
  );
  const source = screen.getByText("Example").element();
  const link = new DataTransfer();
  source.dispatchEvent(
    new DragEvent("dragstart", { bubbles: true, dataTransfer: link }),
  );
  document.body.dispatchEvent(
    new DragEvent("dragenter", { bubbles: true, dataTransfer: link }),
  );
  document.body.dispatchEvent(
    new DragEvent("dragover", { bubbles: true, dataTransfer: link }),
  );
  expect(currentDrag()?.held.kind).toBe("link");

  // Escape: the system ends the drag and the source hears only this.
  source.dispatchEvent(
    new DragEvent("dragend", { bubbles: true, dataTransfer: link }),
  );
  expect(currentDrag()).toBeUndefined();

  const files = new DataTransfer();
  files.items.add(new File(["a"], "a.txt"));
  document.body.dispatchEvent(
    new DragEvent("dragenter", { bubbles: true, dataTransfer: files }),
  );
  expect(currentDrag()?.held.kind).toBe("files");
});

// A file drag goes through main, so the window hears of its end, Escape
// included, only as the pointer comes back to it.
it("ends a file drag this window handed to the system at the first pointer event after it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await renderInBrowser(<Window answer="native" onLand={vi.fn()} />);
  trackSelfFileDrag([]);
  const files = new DataTransfer();
  files.items.add(new File(["a"], "a.mp4"));
  document.body.dispatchEvent(
    new DragEvent("dragenter", { bubbles: true, dataTransfer: files }),
  );
  expect(currentDrag()?.held.kind).toBe("files");

  vi.setSystemTime(Date.now() + 500);
  window.dispatchEvent(new PointerEvent("pointermove"));

  expect(currentDrag()).toBeUndefined();
});

it("hands an editor the words of a link only the app opens", async () => {
  const screen = await renderInBrowser(
    <Window
      answer="native"
      link={{
        kind: "link",
        title: "Porto trip",
        url: "instrument://chat/porto",
      }}
      onLand={vi.fn()}
    />,
  );
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  editor.textContent = "editor";
  Object.assign(editor.style, {
    height: "100px",
    left: `${String(PAGE.left)}px`,
    position: "fixed",
    top: `${String(PAGE.top)}px`,
    width: "200px",
  });
  const heard: string[] = [];
  // ProseMirror takes any drag over it, and reads the drop.
  editor.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  editor.addEventListener("drop", (event) => {
    event.preventDefault();
    heard.push(event.dataTransfer?.getData("text/plain") ?? "");
  });
  document.body.append(editor);

  await userEvent.dragAndDrop(
    screen.getByText("Porto trip"),
    screen.getByText("editor"),
  );

  expect(heard).toEqual(["instrument://chat/porto"]);
});
