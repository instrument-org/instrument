import {
  feedbackDraftAtom,
  openReportDialog,
  reportDialogAtom,
} from "@/client/atoms/report-dialog";
import { helpMenuReport } from "@/client/lib/problem-reports";
import { renderWithDefaultStore } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToolOfferFeedback } from "./tool-offer-feedback";

const mocks = vi.hoisted(() => ({
  feedbackPicture:
    vi.fn<
      (
        input: object,
      ) => Promise<{ base64Data: string; mimeType: string } | null>
    >(),
  setOfferFeedback: vi.fn<(input: { enabled: boolean }) => Promise<void>>(),
  settle: vi.fn<(input: { outcome: string }) => Promise<void>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    problems: {
      setOfferFeedback: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: mocks.setOfferFeedback,
        }),
      },
    },
    workspace: {
      chats: {
        feedbackPicture: { call: mocks.feedbackPicture },
        settleFeedbackOffer: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.settle,
          }),
        },
      },
    },
  }),
}));

const chatId = ChatIdSchema.parse("2026-10-27-pricing");
const input = {
  title: "Zendesk's page crashed the browser tab three times in a row",
  reason: "Other sites loaded fine, so this looks like a bug in Instrument.",
  writeup: "The tab crashed each of three times.",
};

const part = (output: unknown, tag?: string) =>
  ({
    input: { ...input, tag },
    metadata: {
      id: StoreId.newPartId(),
      messageId: StoreId.newMessageId(),
      sessionId: StoreId.newSessionId(),
    },
    output,
    state: "output-available",
    toolCallId: "call-1",
    type: "tool-offer_feedback",
  }) as unknown as Parameters<typeof ToolOfferFeedback>[0]["part"];

beforeEach(() => {
  mocks.setOfferFeedback.mockReset().mockResolvedValue();
  mocks.settle.mockReset().mockResolvedValue();
  mocks.feedbackPicture.mockReset().mockResolvedValue(null);
  getDefaultStore().set(reportDialogAtom, null);
  getDefaultStore().set(feedbackDraftAtom, null);
});

describe("ToolOfferFeedback", () => {
  it("draws nothing for an offer the app refused", () => {
    const { container } = renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: false, reason: "recent" })}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("opens the feedback dialog with the agent's write-up", async () => {
    renderWithDefaultStore(
      <ToolOfferFeedback chatId={chatId} part={part({ offered: true })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Review and send" }));
    await waitFor(
      () => {
        expect(getDefaultStore().get(reportDialogAtom)).not.toBeNull();
      },
      { interval: 1 },
    );
    expect(mocks.feedbackPicture).not.toHaveBeenCalled();
    expect(getDefaultStore().get(reportDialogAtom)).toMatchObject({
      chatId,
      kind: "feedback",
      surface: "agent-offer",
      tag: "bug",
      writeup: { text: input.writeup, title: input.title },
    });
  });

  it("says it sends the answer when the person asked, and carries the report it is for", async () => {
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ asked: true, offered: true, report: "k7q2mxa4hn3w" })}
      />,
    );
    expect(
      screen.getByText("Send this answer to the Instrument team"),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Not now", "Review and send"]);
    fireEvent.click(screen.getByRole("button", { name: "Review and send" }));
    await waitFor(
      () => {
        expect(getDefaultStore().get(reportDialogAtom)).toMatchObject({
          answerTo: "k7q2mxa4hn3w",
          tag: undefined,
          writeup: {
            text: `${input.writeup}\n\nFor report k7q2mxa4hn3w.`,
            title: input.title,
          },
        });
      },
      { interval: 1 },
    );
  });

  it("suggests an app with one button, no chat attached, and the write-up done", () => {
    const suggested = { offered: true, suggestion: { name: "Clio" } };
    renderWithDefaultStore(
      <ToolOfferFeedback chatId={chatId} part={part(suggested)} />,
    );
    expect(
      screen.getByText("Should we add Clio to the Instrument app directory?"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Suggest Clio" }));
    const request = getDefaultStore().get(reportDialogAtom);
    expect(request).toMatchObject({
      suggestedApp: "Clio",
      surface: "suggest-app",
      tag: "idea",
      writeup: { text: input.writeup, title: "Add Clio to the app directory" },
    });
    expect(request).not.toHaveProperty("chatId");
    expect(getDefaultStore().get(feedbackDraftAtom)).toMatchObject({
      sendActions: false,
      suggestedApp: "Clio",
    });
  });

  it("starts other feedback without a suggestion the person added nothing to, and keeps one they wrote on", () => {
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, suggestion: { name: "Clio" } })}
      />,
    );
    const store = getDefaultStore();
    const suggest = () => {
      fireEvent.click(screen.getByRole("button", { name: "Suggest Clio" }));
    };
    suggest();
    openReportDialog(helpMenuReport());
    expect(store.get(feedbackDraftAtom)).toMatchObject({
      suggestedApp: undefined,
      writeups: [],
    });

    store.set(feedbackDraftAtom, null);
    suggest();
    store.set(
      feedbackDraftAtom,
      (draft) => draft && { ...draft, note: "We bill from it." },
    );
    openReportDialog(helpMenuReport());
    expect(store.get(feedbackDraftAtom)).toMatchObject({
      note: "We bill from it.",
      suggestedApp: undefined,
      writeups: [{ title: "Add Clio to the app directory" }],
    });
  });

  it("thanks the person once it is sent, and goes away when closed", async () => {
    const suggestion = { name: "Clio" };
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, suggestion })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(
      () => {
        expect(mocks.settle.mock.calls[0]?.[0]).toMatchObject({
          outcome: "dismissed",
        });
      },
      { interval: 1 },
    );
    const { container } = renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, outcome: "dismissed", suggestion })}
      />,
    );
    expect(container.innerHTML).toBe("");
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, outcome: "sent", suggestion })}
      />,
    );
    expect(screen.getByText("Thanks for suggesting Clio.")).toBeTruthy();
  });

  it("opens the dialog on the tag the call gave", async () => {
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ asked: true, offered: true }, "idea")}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Review and send" }));
    await waitFor(
      () => {
        expect(getDefaultStore().get(reportDialogAtom)).toMatchObject({
          tag: "idea",
        });
      },
      { interval: 1 },
    );
  });

  // A stored offer's picture is a blob's name: the conversation reads no
  // bytes, so the card reads them when the person opens the report.
  it("attaches the window picture it reads back from the chat's records", async () => {
    mocks.feedbackPicture.mockResolvedValue({
      base64Data: "iVBORw0KGgo=",
      mimeType: "image/png",
    });
    const stored = part({
      offered: true,
      picture: {
        blob: "sha256-abc.png",
        bytes: 8,
        height: 1,
        mediaType: "image/png",
        mimeType: "image/png",
        viewHeight: 1,
        viewWidth: 1,
        width: 1,
      },
    });
    renderWithDefaultStore(<ToolOfferFeedback chatId={chatId} part={stored} />);
    fireEvent.click(screen.getByRole("button", { name: "Review and send" }));
    await waitFor(
      () => {
        expect(getDefaultStore().get(reportDialogAtom)).not.toBeNull();
      },
      { interval: 1 },
    );
    expect(mocks.feedbackPicture.mock.calls[0]?.[0]).toEqual({
      id: chatId,
      messageId: stored.metadata.messageId,
      partId: stored.metadata.id,
      sessionId: stored.metadata.sessionId,
    });
    expect(
      getDefaultStore()
        .get(feedbackDraftAtom)
        ?.pendingPictures.map((file) => [file.name, file.type, file.size]),
    ).toEqual([["window.png", "image/png", 8]]);
  });

  it("puts the offer away, and stops the offers when asked", async () => {
    renderWithDefaultStore(
      <ToolOfferFeedback chatId={chatId} part={part({ offered: true })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Don’t offer again" }));
    await waitFor(
      () => {
        expect(mocks.settle).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(mocks.settle.mock.calls[0]?.[0]).toMatchObject({
      outcome: "dismissed",
    });
    expect(mocks.setOfferFeedback.mock.calls[0]?.[0]).toEqual({
      enabled: false,
    });
  });

  it("says it was sent once it was", () => {
    renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, outcome: "sent" })}
      />,
    );
    expect(screen.getByText("Sent to the Instrument team")).toBeTruthy();
    expect(document.querySelector(".chat-box")).toBeNull();
  });

  it("draws nothing once it was turned down", () => {
    const { container } = renderWithDefaultStore(
      <ToolOfferFeedback
        chatId={chatId}
        part={part({ offered: true, outcome: "dismissed" })}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
