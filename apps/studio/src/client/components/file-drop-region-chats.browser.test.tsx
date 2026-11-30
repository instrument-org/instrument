import { FileDropRegion } from "@/client/components/file-drop-region";
import { useContentDrag } from "@/client/components/window/drag/content-drag";
import {
  currentDrag,
  pressToDrag,
  useDropTarget,
} from "@/client/components/window/drag/session";
import { type WindowHeld } from "@/client/components/window/drag/types";
import { useSystemDrags } from "@/client/components/window/drag/use-drag-system";
import { renderInBrowser } from "@/tests/render-browser";
import { chatAddressOf } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";

vi.mock("@/client/rpc/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/rpc/client")>()),
  rpcClient: {
    files: { dragged: { call: () => Promise.resolve({ files: null }) } },
    utils: { prepareDrag: { call: () => Promise.resolve() } },
  },
}));

const NOTE = "Drop to attach to your message";
const PORTO = "2026-11-02-porto" as ChatId;
const OWN = "2026-11-30-reply" as ChatId;

/**
 * A box as a chat's composer has it, with a field to type in, inside a page
 * that leaves content to whatever under it takes it (`pageLandingOf`'s
 * "native"), and the handles a chat and a web page are dragged out by.
 */
function Box({ onChatDropped }: { onChatDropped: (chat: ChatId) => void }) {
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
  return (
    <>
      <span {...chatDrag}>Porto trip</span>
      <span {...pageDrag}>Example</span>
      <FileDropRegion
        note={NOTE}
        onChatDropped={onChatDropped}
        onFilesDropped={vi.fn()}
        ownChat={OWN}
      >
        <textarea aria-label="Message" style={{ height: 80 }} />
      </FileDropRegion>
    </>
  );
}

async function drawBox() {
  const onChatDropped = vi.fn();
  const screen = await renderInBrowser(<Box onChatDropped={onChatDropped} />, {
    store: getDefaultStore(),
  });
  const field = screen.getByRole("textbox", { name: "Message" });
  return {
    field,
    isRingUp: () => screen.container.textContent.includes(NOTE),
    onChatDropped,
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
