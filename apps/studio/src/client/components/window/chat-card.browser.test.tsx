// Where the folded files card is while the reader scrolls: the stylesheet and
// the keyboard's focus decide what shows, which jsdom has neither of.
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/client/components/ui/message-scroller";
import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { noop } from "radashi";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { ChatCard } from "./chat-card";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.chats.live.files"
          ? {
              links: [],
              made: ["quotes.pdf", "notes.md"].map((name) => ({
                at: Date.UTC(2026, 10, 14, 12),
                hostPath: `/tmp/${name}`,
                isHere: true,
                messageId: "msg",
                path: `/work/${name}`,
              })),
              sent: [],
            }
          : undefined,
    },
  ),
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () => ({ queryFn: () => [], queryKey: ["chat-list"] }),
}));

const chatId = ChatIdSchema.parse("2026-11-14-roofer-quotes");

afterEach(() => {
  localStorage.clear();
});

async function show() {
  await renderInBrowser(
    <MessageScrollerProvider>
      <div style={{ height: 400, position: "relative", width: 1200 }}>
        <ChatCard chatId={chatId} onBesideChange={noop} />
        <MessageScroller>
          <MessageScrollerViewport style={{ height: 400 }}>
            <MessageScrollerContent>
              <MessageScrollerItem style={{ height: 3000 }} />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </div>
    </MessageScrollerProvider>,
  );
  await vi.waitFor(() => {
    expect(card()).toBeTruthy();
  });
  await wheel(-400);
}

const card = () => document.querySelector("[data-chat-card]");
const head = () => card()?.querySelector("button");
const opacity = () => {
  const element = card();
  return element ? Number(getComputedStyle(element).opacity) : undefined;
};

async function wheel(deltaY: number) {
  const viewport = document.querySelector(
    "[data-slot=message-scroller-viewport]",
  );
  viewport?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY }));
  viewport?.scrollBy({ top: deltaY });
  await nextFrames();
}

async function nextFrames() {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

const pressedAt = () => {
  const box = head()?.getBoundingClientRect();
  return box
    ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    : null;
};

it("is out of the way as the reader scrolls up, and back as they scroll down", async () => {
  await show();
  await vi.waitFor(() => {
    expect(opacity()).toBe(0);
  });
  // What it was over can be pressed and selected.
  expect(card()?.contains(pressedAt())).toBe(false);

  await wheel(40);
  await vi.waitFor(() => {
    expect(opacity()).toBe(1);
  });
  expect(card()?.contains(pressedAt())).toBe(true);
});

it("comes back for the keyboard", async () => {
  await show();
  await vi.waitFor(() => {
    expect(opacity()).toBe(0);
  });
  // The window has the keyboard, which the test's frame starts without.
  window.focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(head());
  await vi.waitFor(() => {
    expect(opacity()).toBe(1);
  });
});

it("stays while it is open, and where it was just folded until the reader scrolls up again", async () => {
  await show();
  await wheel(40);
  head()?.click();
  await vi.waitFor(() => {
    expect(card()?.getAttribute("data-chat-card")).toBe("open");
  });
  await wheel(-200);
  expect(opacity()).toBe(1);

  head()?.click();
  await vi.waitFor(() => {
    expect(card()?.getAttribute("data-chat-card")).toBe("folded");
  });
  await nextFrames();
  expect(opacity()).toBe(1);

  await wheel(-200);
  await vi.waitFor(() => {
    expect(opacity()).toBe(0);
  });
});
