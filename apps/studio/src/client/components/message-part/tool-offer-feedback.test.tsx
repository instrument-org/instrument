import {
  feedbackDraftAtom,
  reportDialogAtom,
} from "@/client/atoms/report-dialog";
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
  sendFeedback:
    vi.fn<(input: { items: object[]; title: string }) => Promise<object>>(),
  setOfferFeedback: vi.fn<(input: { enabled: boolean }) => Promise<void>>(),
  settle: vi.fn<(input: { outcome: string }) => Promise<void>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    problems: {
      sendFeedback: { call: mocks.sendFeedback },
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
  mocks.sendFeedback.mockReset().mockResolvedValue({ id: "report" });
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

  describe("a suggestion of apps for the directory", () => {
    const suggestion = {
      apps: [
        { name: "Clio", site: "clio.com" },
        { name: "Harvest", site: "getharvest.com" },
      ],
      name: "Clio and Harvest",
    };
    const show = (output: object) =>
      renderWithDefaultStore(
        <ToolOfferFeedback
          chatId={chatId}
          part={part({ offered: true, ...output })}
        />,
      );
    const titles = () =>
      mocks.sendFeedback.mock.calls.map(([report]) => report.title);

    it("sends each app's name and site in one press, with nothing the agent wrote", async () => {
      show({ suggestion });
      fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
      expect(
        await screen.findByText("Thanks for suggesting Clio and Harvest."),
      ).toBeTruthy();
      expect(getDefaultStore().get(reportDialogAtom)).toBeNull();
      expect(titles()).toEqual(["App to add: Clio", "App to add: Harvest"]);
      expect(mocks.sendFeedback.mock.calls[0]?.[0]).toMatchObject({
        items: [
          {
            files: [
              {
                content: "# Add Clio to the app directory\n\nClio (clio.com)\n",
                path: "writeup.md",
              },
            ],
          },
        ],
        surface: "suggest-app",
        tag: "idea",
      });
      expect(JSON.stringify(mocks.sendFeedback.mock.calls)).not.toContain(
        input.writeup,
      );
      expect(mocks.settle.mock.calls[0]?.[0]).toMatchObject({
        outcome: "sent",
      });
    });

    it("tries again only the apps that didn't go through", async () => {
      mocks.sendFeedback
        .mockResolvedValueOnce({ id: "one" })
        .mockRejectedValueOnce(new Error("offline"));
      show({ suggestion });
      fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      expect(
        await screen.findByText("Thanks for suggesting Clio and Harvest."),
      ).toBeTruthy();
      expect(titles()).toEqual([
        "App to add: Clio",
        "App to add: Harvest",
        "App to add: Harvest",
      ]);
      expect(mocks.settle).toHaveBeenCalledOnce();
    });

    it("sends an offer an earlier build made by its name alone", async () => {
      show({ suggestion: { name: "Clio" } });
      fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
      await screen.findByText("Thanks for suggesting Clio.");
      expect(titles()).toEqual(["App to add: Clio"]);
    });

    it("goes away when closed", async () => {
      show({ suggestion });
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(
        () => {
          expect(mocks.settle.mock.calls[0]?.[0]).toMatchObject({
            outcome: "dismissed",
          });
        },
        { interval: 1 },
      );
      const { container } = show({ outcome: "dismissed", suggestion });
      expect(container.innerHTML).toBe("");
      expect(mocks.sendFeedback).not.toHaveBeenCalled();
    });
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
