// Laid out for real, since jsdom has no boxes and never scrolls.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { installChatWheels } from "./chat-wheels";

const { noteChatStuck } = vi.hoisted(() => ({
  noteChatStuck: vi.fn((_input: unknown) => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: { noteChatStuck: { call: noteChatStuck } },
  }),
}));

let uninstall: () => void;
let chat: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  document.body.innerHTML = `
    <div data-slot="message-scroller-viewport" style="position:fixed;inset:0 auto auto 0;width:300px;height:300px;overflow-y:auto">
      <div id="row" style="height:2000px"></div>
      <div id="table" style="height:100px;overflow-y:auto"><div id="cell" style="height:500px"></div></div>
    </div>`;
  chat = byId("row").parentElement ?? document.body;
  chat.scrollTop = 500;
  uninstall = installChatWheels();
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
  noteChatStuck.mockClear();
  document.body.replaceChildren();
});

function byId(id: string) {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`no ${id}`);
  }
  return element;
}

/** Turns the wheel five times over the chat. Sent from a script, it scrolls nothing itself. */
function turn(target: Element, init: WheelEventInit = {}) {
  for (let i = 0; i < 5; i += 1) {
    target.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 100,
        deltaY: 40,
        ...init,
      }),
    );
  }
}

const settle = () => vi.advanceTimersByTime(300);

it("tells a chat that its own wheels left where it was, once", () => {
  turn(byId("row"));
  settle();
  turn(byId("row"));
  settle();
  expect(noteChatStuck).toHaveBeenCalledTimes(1);
  expect(noteChatStuck).toHaveBeenCalledWith(
    expect.objectContaining({ down: 200, over: undefined, wheels: 5 }),
  );
});

it("names what stood over the chat and took its wheels", () => {
  const cover = document.createElement("div");
  cover.className = "cover";
  cover.style.cssText = "position:fixed;inset:0";
  document.body.append(cover);
  turn(cover);
  settle();
  expect(noteChatStuck).toHaveBeenCalledWith(
    expect.objectContaining({ over: "div.cover" }),
  );
});

it.each<[string, () => void]>([
  [
    "a chat that moved",
    () => {
      turn(byId("row"));
      chat.scrollTop += 200;
    },
  ],
  [
    "a chat at its end",
    () => {
      chat.scrollTop = chat.scrollHeight;
      turn(byId("row"));
    },
  ],
  [
    "a chat at its start",
    () => {
      chat.scrollTop = 0;
      turn(byId("row"), { deltaY: -40 });
    },
  ],
  [
    "a table inside it that scrolls",
    () => {
      turn(byId("cell"));
    },
  ],
  [
    "a sideways swipe",
    () => {
      turn(byId("row"), { deltaX: 90 });
    },
  ],
  [
    "a swipe that began on something beside it",
    () => {
      const beside = document.createElement("div");
      beside.style.cssText =
        "position:fixed;left:400px;top:0;width:50px;height:50px";
      document.body.append(beside);
      turn(beside);
    },
  ],
  [
    "a menu over it",
    () => {
      const menu = document.createElement("div");
      menu.role = "menu";
      menu.style.cssText = "position:fixed;inset:0";
      document.body.append(menu);
      turn(menu);
    },
  ],
])("tells nothing of %s", (_name, act) => {
  act();
  settle();
  expect(noteChatStuck).not.toHaveBeenCalled();
});
