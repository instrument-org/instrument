import { LinkClosedError } from "@/client/rpc/host-link";
import { StoreId, ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import { createMessageOptions, holdSendsUntilOpened } from "./message-sends";

const { call, sentFromDraft } = vi.hoisted(() => ({
  call: vi.fn(),
  sentFromDraft: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      message: {
        create: { call, mutationOptions: () => ({}) },
        sentFromDraft: { call: sentFromDraft },
      },
    },
  }),
}));

const id = ChatIdSchema.parse("2026-10-01-message-sends");

describe("createMessageOptions", () => {
  it("holds a send into a chat until its opening message settles", async () => {
    call.mockResolvedValue({ sessionId: "unused" });
    const sessionId = StoreId.newSessionId();
    const opened = holdSendsUntilOpened(sessionId);

    const sending = createMessageOptions().mutationFn({
      id,
      modelURI: "test/model",
      prompt: "and another thing",
      sessionId,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(call).not.toHaveBeenCalled();

    opened();
    await sending;
    expect(call).toHaveBeenCalledOnce();
  });

  it("sends at once into a chat that is not opening", async () => {
    call.mockClear();
    call.mockResolvedValue({ sessionId: "unused" });
    await createMessageOptions().mutationFn({
      id,
      modelURI: "test/model",
      prompt: "hello",
      sessionId: StoreId.newSessionId(),
    });
    expect(call).toHaveBeenCalledOnce();
  });

  describe("a send the host's run ended under", () => {
    function send(fromDraft?: string) {
      call.mockRejectedValueOnce(new LinkClosedError());
      sentFromDraft.mockClear();
      const sessionId = StoreId.newSessionId();
      return {
        sending: createMessageOptions().mutationFn({
          ...(fromDraft ? { fromDraft } : {}),
          id,
          modelURI: "test/model",
          prompt: "water the tomatoes",
          sessionId,
        }),
        sessionId,
      };
    }

    it("is sent where the next run finds its draft's message stored", async () => {
      sentFromDraft.mockResolvedValueOnce(true);
      const { sending, sessionId } = send("draft-1");
      await expect(sending).resolves.toEqual({ sessionId });
      expect(sentFromDraft).toHaveBeenCalledWith({
        draftId: "draft-1",
        id,
        sessionId,
      });
    });

    it.each([
      ["finds no message from it", () => Promise.resolve(false)],
      ["can't read the chat", () => Promise.reject(new Error("unreadable"))],
    ])("fails where the next run %s", async (_, answer) => {
      sentFromDraft.mockImplementationOnce(answer);
      await expect(send("draft-1").sending).rejects.toBeInstanceOf(
        LinkClosedError,
      );
    });

    it("fails without asking where it came from no draft", async () => {
      await expect(send().sending).rejects.toBeInstanceOf(LinkClosedError);
      expect(sentFromDraft).not.toHaveBeenCalled();
    });
  });
});
