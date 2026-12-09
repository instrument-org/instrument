import {
  DeviceIdSchema,
  type SessionMessage,
  StoreId,
} from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import { renderInBrowser } from "../../tests/render-browser";
import { AssistantMessagesFooter } from "./assistant-messages-footer";

const sessionId = StoreId.newSessionId();
const messageId = StoreId.newMessageId();

vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    workspace: {
      chats: {
        undoableReplies: {
          queryOptions: () => ({
            queryFn: () => [
              {
                back: [{ copy: "/v1.svg", file: "/Users/mac-user/turtle.svg" }],
                messageId,
                stay: [],
              },
            ],
            queryKey: ["undoable"],
          }),
        },
      },
    },
  },
}));
vi.mock("@/client/hooks/use-agent-session-status", () => ({
  useAgentSessionStatus: () => ({ isChatRunning: false }),
}));

const reply = {
  id: messageId,
  metadata: {
    createdAt: new Date(Date.now() - 60_000),
    finishedAt: new Date(Date.now() - 48_000),
    finishReason: "stop",
    modelId: "anthropic/claude-haiku-5.5",
    msToFinish: 12_000,
    providerId: "anthropic",
    sessionId,
  },
  parts: [
    {
      data: {
        device: DeviceIdSchema.parse("dev_ABCDEFGH"),
        // The footer asks only whether the reply recorded any.
        files: [],
      },
      metadata: {
        createdAt: new Date(0),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-fileVersions",
    },
  ],
  role: "assistant",
} satisfies SessionMessage.AssistantWithParts;

describe("AssistantMessagesFooter at narrow widths", () => {
  // One row per step the row drops by, each the widest that takes it.
  it.each([
    [400, 1, true, ["12s", "Claude", "ago", "Undo changes"]],
    [360, 1, true, ["Claude", "ago", "Undo changes"]],
    // The app's zoom puts rects in on-screen px and gaps and margins in layout
    // px. Just under where the time taken fits, so the row's three gaps read
    // unscaled would make room that isn't there.
    [388, 1.5, true, ["Claude", "ago", "Undo changes"]],
    // Without Undo, when it was sent outlasts a column this narrow.
    [160, 1, false, ["ago"]],
    [240, 1, true, ["Undo changes"]],
    [120, 1, true, []],
  ] as const)(
    "keeps the row one line at %ipx and zoom %d (Undo %s), showing %j",
    async (width, zoom, withUndo, shown) => {
      const screen = await renderInBrowser(
        <div style={{ width, zoom }}>
          <AssistantMessagesFooter
            alwaysVisible
            chatId={withUndo ? ("chat" as never) : undefined}
            messages={[reply]}
          />
        </div>,
      );
      const copy = screen.getByRole("button", { name: "Copy" });
      await expect.element(copy).toBeVisible();
      const row = copy.element().closest("div.relative.flex");
      const at = (element: Element) => element.getBoundingClientRect();
      console.log(
        "DBG",
        JSON.stringify((row as HTMLElement).innerText),
        row?.querySelectorAll("[data-dropped]").length,
        [...(row?.children ?? [])]
          .map((c) => `${c.className}:${at(c).left}-${at(c).right}`)
          .join(" | "),
      );
      // The end buttons' negative margins put their icons on the row's
      // edges, a button's padding past each.
      expect(row?.scrollWidth).toBeLessThanOrEqual(width + 4);
      if (withUndo) {
        const undo = screen.getByRole("button", { name: "Undo changes" });
        // One line: Undo sits level with Copy, at the row's far end.
        expect(
          Math.abs(at(undo.element()).top - at(copy.element()).top),
        ).toBeLessThan(4);
        expect(at(undo.element()).right).toBeGreaterThan(width - 12);
      }
      // What shows fits beside the buttons rather than running under Undo.
      const visible = (element: Element) =>
        element.checkVisibility({ visibilityProperty: true });
      const details = [
        ...(row?.querySelectorAll("[data-footer-detail]") ?? []),
      ].filter(visible);
      const slot = details[0]?.parentElement?.parentElement;
      if (slot && details[0]?.parentElement) {
        expect(at(details[0].parentElement).right).toBeLessThanOrEqual(
          at(slot).right + 0.5,
        );
      }
      const text = (row as HTMLElement | null)?.innerText ?? "";
      console.log(
        "DBG",
        JSON.stringify(text),
        row?.querySelectorAll("[data-dropped]").length,
        [...(row?.children ?? [])]
          .map((c) => `${c.className}:${at(c).left}-${at(c).right}`)
          .join(" | "),
      );
      for (const each of ["12s", "Claude", "ago", "Undo changes"]) {
        expect({ [each]: text.includes(each) }).toEqual({
          [each]: (shown as readonly string[]).includes(each),
        });
      }
      // A dot between each two items that show, and none left over.
      const dots = [...(row?.querySelectorAll("span[aria-hidden]") ?? [])]
        .filter((dot) => dot.textContent === "·")
        .filter(visible);
      expect(dots.length).toBe(Math.max(0, details.length - 1));
    },
  );
});
