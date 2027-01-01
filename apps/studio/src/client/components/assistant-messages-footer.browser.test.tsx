import {
  DeviceIdSchema,
  type SessionMessage,
  StoreId,
} from "@instrument-org/workspace/client";
import interUrl from "@fontsource/inter/files/inter-latin-400-normal.woff2?url";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { renderInBrowser } from "../../tests/render-browser";
import { AssistantMessagesFooter } from "./assistant-messages-footer";

const sessionId = StoreId.newSessionId();
const messageId = StoreId.newMessageId();
/** Whether the reply's file still holds what the reply left. */
const file = vi.hoisted(() => ({ isAsLeft: true }));
const info = vi.hoisted(() => vi.fn());
const developerMode = vi.hoisted(() => ({ isOn: false }));
const success = vi.hoisted(() => vi.fn());
const errorsForAgent = vi.hoisted(() => vi.fn(() => "The errors, whole"));

vi.mock("@/client/lib/toast", () => ({ toast: { info, success } }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        errorsForAgent: { call: errorsForAgent },
        undoableReplies: {
          queryOptions: () => ({
            queryFn: () =>
              file.isAsLeft
                ? [
                    {
                      back: [
                        {
                          copy: "/v1.svg",
                          file: "/Users/mac-user/turtle.svg",
                        },
                      ],
                      messageId,
                      stay: [],
                    },
                  ]
                : [],
            queryKey: ["undoable"],
          }),
        },
        live: {
          ratedReplies: {
            experimental_liveOptions: () => ({
              queryFn: () => ({}),
              queryKey: ["ratedReplies"],
            }),
          },
        },
      },
    },
  }),
}));
vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => developerMode.isOn,
  useTabDeveloperMode: () => developerMode.isOn,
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
      metadata: {
        createdAt: new Date(0),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      text: "The report is ready.",
      type: "text",
    },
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
    [408, true, ["Claude", "ago", "Undo changes"]],
    [388, true, ["ago", "Undo changes"]],
    [288, true, ["Undo changes"]],
    [192, true, []],
    // Without Undo, when it was sent outlasts a column this narrow.
    [222, false, ["ago"]],
  ] as const)(
    "keeps the row one line at %ipx (Undo %s), showing %j",
    async (width, withUndo, shown) => {
      const screen = await renderInBrowser(
        <div style={{ width }}>
          <AssistantMessagesFooter
            alwaysVisible
            chatId={withUndo ? ("chat" as never) : undefined}
            messages={[reply]}
          />
        </div>,
      );
      const copy = screen.getByRole("button", { name: "Copy" });
      await expect.element(copy).toBeVisible();
      // The widths each row is chosen for are Inter's, which the first test
      // in a run can render ahead of. The frame after is for the fit the
      // font's arrival sets off.
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      const row = copy.element().closest("div.relative.flex");
      const at = (element: Element) => element.getBoundingClientRect();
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
      for (const each of ["Claude", "ago", "Undo changes"]) {
        expect({ [each]: text.includes(each) }).toEqual({
          [each]: (shown as readonly string[]).includes(each),
        });
      }
      // The model's mark outlasts its name.
      const mark = row?.querySelector("[data-footer-detail='model'] svg");
      expect(mark && visible(mark)).toBe(true);
      // A dot between each two items that show, and none left over.
      const dots = [...(row?.querySelectorAll("span[aria-hidden]") ?? [])]
        .filter((dot) => dot.textContent === "·")
        .filter(visible);
      expect(dots.length).toBe(Math.max(0, details.length - 1));
    },
  );

  it("brings back what fits once a narrower font loads", async () => {
    const family = "Footer Late Face";
    const face = new FontFace(family, `url(${interUrl})`, {
      display: "swap",
      weight: "100 900",
    });
    onTestFinished(() => {
      document.fonts.delete(face);
    });
    const screen = await renderInBrowser(
      <div style={{ fontFamily: `"${family}", monospace`, width: 310 }}>
        <AssistantMessagesFooter
          alwaysVisible
          chatId={"chat" as never}
          messages={[reply]}
        />
      </div>,
    );
    await expect
      .element(screen.getByRole("button", { name: "Undo changes" }))
      .toBeVisible();
    const row = screen
      .getByRole("button", { name: "Copy" })
      .element()
      .closest<HTMLElement>("div.relative.flex");
    // Set in the wide fallback, when it was sent doesn't fit.
    expect(row?.innerText).not.toContain("ago");

    document.fonts.add(face);
    await face.load();
    await expect.poll(() => row?.innerText).toContain("ago");
  });
});

describe("AssistantMessagesFooter's Undo changes", () => {
  // Undo is named for the last of them: the follow-up once a task finished.
  it("shows for a reply whose earlier message handed over a file too", async () => {
    const earlier = { ...reply, id: StoreId.newMessageId() };
    const screen = await renderInBrowser(
      <AssistantMessagesFooter
        alwaysVisible
        chatId={"chat" as never}
        messages={[earlier, reply]}
      />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Undo changes" }))
      .toBeVisible();
  });

  it("says the file has changed when it was edited after the button showed", async () => {
    onTestFinished(() => {
      file.isAsLeft = true;
    });
    const screen = await renderInBrowser(
      <AssistantMessagesFooter
        alwaysVisible
        chatId={"chat" as never}
        messages={[reply]}
      />,
    );
    const undo = screen.getByRole("button", { name: "Undo changes" });
    await expect.element(undo).toBeVisible();
    file.isAsLeft = false;
    await undo.click();
    await expect
      .poll(() => info.mock.calls)
      .toEqual([["That file has changed since this reply"]]);
    expect(screen.getByRole("alertdialog").query()).toBeNull();
  });
});

describe("AssistantMessagesFooter's sources", () => {
  // A long chat mounts a footer per turn as it is scrolled back through, and
  // a closed Radix collapsible still mounts its content's box and reads its
  // computed style, a style recalculation per turn.
  it("reads no computed style for a closed list, and opens and closes it", async () => {
    const reads = vi.spyOn(window, "getComputedStyle");
    onTestFinished(() => {
      reads.mockRestore();
    });
    const withSource = {
      ...reply,
      parts: [
        ...reply.parts,
        {
          metadata: {
            createdAt: new Date(0),
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          sourceId: "source-1",
          title: "Tide tables",
          type: "source-url",
          url: "https://example.com/tides",
        },
      ],
    } satisfies SessionMessage.AssistantWithParts;
    const screen = await renderInBrowser(
      <div style={{ width: 600 }}>
        <AssistantMessagesFooter alwaysVisible messages={[withSource]} />
      </div>,
    );
    const sources = screen.getByRole("button", { name: "Sources" });
    await expect.element(sources).toBeVisible();
    await new Promise(requestAnimationFrame);
    const contentReads = () =>
      reads.mock.calls.filter(
        ([element]) =>
          element instanceof HTMLElement &&
          element.dataset.slot === "collapsible-content",
      ).length;
    expect(contentReads()).toBe(0);

    await sources.click();
    await expect.element(screen.getByText("Tide tables")).toBeVisible();
    await sources.click();
    await expect
      .element(screen.getByText("Tide tables"))
      .not.toBeInTheDocument();
  });
});

describe("AssistantMessagesFooter's count of errors", () => {
  const errors = [
    {
      afterMs: 48_000,
      asked: "instrument app sheets read | head",
      lastedMs: 1000,
      messageId,
      said: "Unknown option --sheet",
      title: "instrument failed (exit 3)",
    },
  ];

  it.each([true, false])("with developer mode %s", async (isOn) => {
    developerMode.isOn = isOn;
    const screen = await renderInBrowser(
      <div style={{ width: 428 }}>
        <AssistantMessagesFooter errors={errors} messages={[reply]} />
      </div>,
    );
    const count = screen.getByRole("button", { name: "1 error" });
    if (!isOn) {
      await expect.element(count).not.toBeInTheDocument();
      return;
    }
    // The count is up while the buttons beside it wait for the pointer.
    const opacity = (element: Element) =>
      element.checkVisibility({ opacityProperty: true });
    expect(opacity(count.element())).toBe(true);
    expect(
      opacity(screen.getByRole("button", { name: "Copy" }).element()),
    ).toBe(false);
    await count.click();
    await expect.element(screen.getByText("0:48")).toBeVisible();
    await expect
      .element(screen.getByText("Unknown option --sheet"))
      .toBeVisible();
  });

  it("copies the errors for an agent", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    onTestFinished(() => {
      writeText.mockRestore();
    });
    developerMode.isOn = true;
    const screen = await renderInBrowser(
      <AssistantMessagesFooter
        chatId={"chat" as never}
        errors={errors}
        messages={[reply]}
      />,
    );
    await screen.getByRole("button", { name: "1 error" }).click();
    await screen.getByRole("button", { name: "Copy for an agent" }).click();
    await expect
      .poll(() => writeText.mock.calls)
      .toEqual([["The errors, whole"]]);
    expect(errorsForAgent).toHaveBeenCalledWith({
      errors: [{ messageId, title: "instrument failed (exit 3)" }],
      id: "chat",
      sessionId,
    });
  });
});
