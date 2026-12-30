import { FileDropRegion } from "@/client/components/file-drop-region";
import { useContentDrag } from "@/client/components/window/drag/content-drag";
import {
  currentDrag,
  followNative,
  pressToDrag,
  releaseNative,
  useDropTarget,
} from "@/client/components/window/drag/session";
import { type WindowHeld } from "@/client/components/window/drag/types";
import { useSystemDrags } from "@/client/components/window/drag/use-drag-system";
import {
  seedWindowTabsAtom,
  windowTabsAtom,
} from "@/client/components/window/window-tabs";
import { fileHref, folderHref } from "@/shared/computer-href";
import { renderInBrowser } from "@/tests/render-browser";
import { chatAddressOf } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { dragged: { call: () => Promise.resolve({ files: null }) } },
    utils: { prepareDrag: { call: () => Promise.resolve() } },
  }),
}));

const NOTE = "Drop to attach to your message";
const PORTO = "2026-11-02-porto" as ChatId;
const OWN = "2026-11-30-reply" as ChatId;

const NOTES = "/Users/mac-user/Notes";
const PLAN = `${NOTES}/plan.md`;
const MENU = "https://example.com/menu";

/** The window's tabs: a file's, a folder's, a web page's and the apps'. */
const TABS = [
  { group: "g", href: fileHref(PLAN), id: "tab_file", kind: "screen" },
  { group: "g", href: folderHref(NOTES), id: "tab_folder", kind: "screen" },
  {
    group: "g",
    id: "tab_page",
    kind: "page",
    openedAt: 0,
    title: "Menu",
    url: MENU,
  },
  { group: "g", href: "/apps", id: "tab_apps", kind: "screen" },
] as const;

/**
 * A box as a chat's composer has it, with a field to type in, inside a page
 * that leaves content to whatever under it takes it (`pageLandingOf`'s
 * "native"), and the handles a chat and a web page are dragged out by, the
 * last as a web page's tab's address field.
 */
function Box({
  onChatDropped,
  onFilePathDropped,
  onFoldersDropped,
  onLinkDropped,
}: {
  onChatDropped: (chat: ChatId) => void;
  onFilePathDropped: (path: string) => void;
  onFoldersDropped: (folders: { path: string; type: "folder" }[]) => void;
  onLinkDropped: (url: string) => void;
}) {
  useSystemDrags();
  useDropTarget({
    landingAt: () => "native",
    rect: () => ({
      height: window.innerHeight,
      left: 0,
      top: 0,
      width: window.innerWidth,
    }),
  });
  const chatDrag = useContentDrag({
    kind: "link",
    title: "Porto trip",
    url: chatAddressOf(PORTO),
  });
  const pageDrag = useContentDrag({
    kind: "link",
    title: "Example",
    url: "https://example.com/",
  });
  const tabFieldDrag = useContentDrag(
    { kind: "link", title: "Menu", url: MENU },
    { tab: "tab_page" },
  );
  return (
    <>
      <span {...chatDrag}>Porto trip</span>
      <span {...pageDrag}>Example</span>
      <span {...tabFieldDrag}>Menu</span>
      <FileDropRegion
        note={NOTE}
        onChatDropped={onChatDropped}
        onFilePathDropped={onFilePathDropped}
        onFilesDropped={vi.fn()}
        onFoldersDropped={onFoldersDropped}
        onLinkDropped={onLinkDropped}
        ownChat={OWN}
      >
        <textarea aria-label="Message" style={{ height: 80 }} />
      </FileDropRegion>
    </>
  );
}

async function drawBox() {
  const onChatDropped = vi.fn();
  const onFilePathDropped = vi.fn();
  const onFoldersDropped = vi.fn();
  const onLinkDropped = vi.fn();
  getDefaultStore().set(seedWindowTabsAtom, {
    activeByGroup: { g: "tab_file" },
    groups: {},
    tabs: [...TABS],
  });
  const screen = await renderInBrowser(
    <Box
      onChatDropped={onChatDropped}
      onFilePathDropped={onFilePathDropped}
      onFoldersDropped={onFoldersDropped}
      onLinkDropped={onLinkDropped}
    />,
    { store: getDefaultStore() },
  );
  const field = screen.getByRole("textbox", { name: "Message" });
  return {
    field,
    isRingUp: () => screen.container.textContent.includes(NOTE),
    onChatDropped,
    onFilePathDropped,
    onFoldersDropped,
    onLinkDropped,
    screen,
  };
}

let letGoOfHeld: (() => void) | undefined;

afterEach(() => {
  letGoOfHeld?.();
  letGoOfHeld = undefined;
  document.body.replaceChildren();
});

/** Presses something the window's own drag holds and carries it into the middle of `over`. */
function carryInto(held: WindowHeld, over: Element) {
  const { height, left, top, width } = over.getBoundingClientRect();
  const at = { x: left + width / 2, y: top + height / 2 };
  const move = (type: string, x: number, y: number) =>
    window.dispatchEvent(
      new PointerEvent(type, {
        buttons: type === "pointermove" ? 1 : 0,
        clientX: x,
        clientY: y,
        isPrimary: true,
      }),
    );
  pressToDrag(
    { button: 0, clientX: at.x, clientY: at.y + 200, isPrimary: true },
    () => ({ grab: { x: 0, y: 0 }, held }),
  );
  move("pointermove", at.x, at.y + 150);
  move("pointermove", at.x, at.y);
  letGoOfHeld = () => {
    move("pointerup", at.x, at.y);
  };
  return letGoOfHeld;
}

/** A side panel chat row, held by the pointer as a shortcut to the chat. */
const chatRow = (chat: ChatId) =>
  ({
    id: `tab_${chat}`,
    kind: "link",
    shortcut: true,
    title: "Porto trip",
    url: chatAddressOf(chat),
  }) as const;

test("puts a side panel chat let go on the box on the message, under the ring", async () => {
  const { field, isRingUp, onChatDropped } = await drawBox();
  const letGo = carryInto(chatRow(PORTO), field.element());
  expect(currentDrag()?.landing).toEqual({
    box: expect.any(String),
    chat: PORTO,
    kind: "attach",
  });
  await vi.waitFor(() => {
    expect(isRingUp()).toBe(true);
  });
  letGo();

  expect(onChatDropped).toHaveBeenCalledWith(PORTO);
  await vi.waitFor(() => {
    expect(isRingUp()).toBe(false);
  });
});

test("leaves the box's own chat held over it to the page around it", async () => {
  const { field, isRingUp, onChatDropped } = await drawBox();
  const letGo = carryInto(chatRow(OWN), field.element());
  expect(currentDrag()?.landing).toBeUndefined();
  expect(isRingUp()).toBe(false);
  letGo();

  expect(onChatDropped).not.toHaveBeenCalled();
});

/** The links a drop handed the field itself, as the composer's editor takes a link's words. */
function dropsHeardBy(field: Element) {
  const heard: string[] = [];
  field.addEventListener("drop", (event) => {
    heard.push(
      (event as DragEvent).dataTransfer?.getData("text/uri-list") ?? "",
    );
  });
  return heard;
}

test("puts a chat link dragged from a reply on the message, and none of its words in the field", async () => {
  const { field, onChatDropped, screen } = await drawBox();
  const heard = dropsHeardBy(field.element());
  await userEvent.dragAndDrop(screen.getByText("Porto trip"), field);

  expect(onChatDropped).toHaveBeenCalledWith(PORTO);
  expect(heard).toEqual([]);
});

test("leaves a web page's link to the field, which takes its words", async () => {
  const { field, onChatDropped, screen } = await drawBox();
  const heard = dropsHeardBy(field.element());
  await userEvent.dragAndDrop(screen.getByText("Example"), field);

  expect(onChatDropped).not.toHaveBeenCalled();
  expect(heard).toEqual(["https://example.com/"]);
});

/** A tab of the window, held by the pointer from its strip. */
const stripTab = (id: string) =>
  ({ group: "g", id, key: id, kind: "tab", side: 0 }) as const;

/** Lets go of a tab held by its address field, in the system's drag, over the middle of `over`. */
function dropByAddressField(id: string, over: Element) {
  const { height, left, top, width } = over.getBoundingClientRect();
  const at = { x: left + width / 2, y: top + height / 2 };
  followNative(stripTab(id), at, false);
  const released = releaseNative(at, false);
  if (released && released !== "refused") {
    released.land(stripTab(id), released.landing);
  }
}

test("attaches a file or a folder dragged by its tab's address field, and the tabs stay where they were", async () => {
  const { field, onFilePathDropped, onFoldersDropped } = await drawBox();
  const { tabs } = getDefaultStore().get(windowTabsAtom);

  dropByAddressField("tab_file", field.element());
  expect(onFilePathDropped).toHaveBeenCalledWith(PLAN);

  dropByAddressField("tab_folder", field.element());
  expect(onFoldersDropped).toHaveBeenCalledWith([
    { path: NOTES, type: "folder" },
  ]);

  expect(getDefaultStore().get(windowTabsAtom).tabs).toEqual(tabs);
});

test("leaves a tab held by the pointer to the page around it, whatever it shows", async () => {
  const { field, isRingUp, onLinkDropped } = await drawBox();
  const letGo = carryInto(stripTab("tab_page"), field.element());
  expect(currentDrag()?.landing).toBeUndefined();
  expect(isRingUp()).toBe(false);
  letGo();

  expect(onLinkDropped).not.toHaveBeenCalled();
});

test("puts a web page's link on the message when its tab is dragged by its address field, and none of its words in the field", async () => {
  const { field, onLinkDropped, screen } = await drawBox();
  const heard = dropsHeardBy(field.element());
  await userEvent.dragAndDrop(screen.getByText("Menu"), field);

  expect(onLinkDropped).toHaveBeenCalledWith(MENU);
  expect(heard).toEqual([]);
});
