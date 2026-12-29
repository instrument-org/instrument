import { LinkClosedError } from "@/client/rpc/host-link";
import { StoreId, ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import {
  createMessageOptions,
  holdSendsUntilOpened,
  sendInOrder,
} from "./message-sends";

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

  it("sends in the order pressed while an earlier send waits for its file", async () => {
    call.mockClear();
    call.mockResolvedValue({ sessionId: "unused" });
    const prompts = () => call.mock.calls.map(([input]) => input.prompt);
    const message = (prompt: string) => ({
      id,
      modelURI: "test/model",
      prompt,
      sessionId: StoreId.newSessionId(),
    });
    let copied = () => {};
    const copy = new Promise<void>((resolve) => {
      copied = resolve;
    });
    const first = sendInOrder(id, async (earlier) => {
      await Promise.all([copy, earlier]);
      await call(message("first"));
      throw new Error("not sent");
    });
    // Given up on before its turn came.
    const second = sendInOrder(id, () => Promise.reject(new Error("no file")));
    const third = createMessageOptions().mutationFn(message("third"));
    // Another chat waits for nothing here.
    const elsewhere = createMessageOptions().mutationFn({
      ...message("elsewhere"),
      id: ChatIdSchema.parse("2026-10-01-other"),
    });
    await expect(second).rejects.toThrow("no file");
    await elsewhere;
    expect(prompts()).toEqual(["elsewhere"]);

    copied();
    await expect(first).rejects.toThrow("not sent");
    await third;
    expect(prompts()).toEqual(["elsewhere", "first", "third"]);
  });

  describe("a send the host's run ended under", () => {
    const claimAgain = vi.fn(() => Promise.resolve());
    function send(fromDraft?: string) {
      call.mockReset();
      call.mockRejectedValueOnce(new LinkClosedError());
      claimAgain.mockClear();
      sentFromDraft.mockClear();
      const sessionId = StoreId.newSessionId();
      return {
        sending: createMessageOptions({ claimAgain }).mutationFn({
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
      expect(call).toHaveBeenCalledOnce();
    });

    it("asks the run after where the next one ends before it says", async () => {
      sentFromDraft
        .mockRejectedValueOnce(new LinkClosedError())
        .mockResolvedValueOnce(true);
      const { sending, sessionId } = send("draft-1");
      await expect(sending).resolves.toEqual({ sessionId });
    });

    it("goes again, its draft claimed again before, where the next run has no message from it", async () => {
      sentFromDraft.mockResolvedValueOnce(false);
      const { sending, sessionId } = send("draft-1");
      call.mockImplementationOnce(() => {
        expect(claimAgain).toHaveBeenCalledWith({
          chatId: id,
          id: "draft-1",
          words: "water the tomatoes",
        });
        return Promise.resolve({ sessionId });
      });
      await expect(sending).resolves.toEqual({ sessionId });
      expect(call).toHaveBeenCalledTimes(2);
    });

    it("fails where the run it goes again in ends too", async () => {
      sentFromDraft.mockResolvedValue(false);
      const { sending } = send("draft-1");
      call.mockRejectedValue(new LinkClosedError());
      await expect(sending).rejects.toBeInstanceOf(LinkClosedError);
      expect(call).toHaveBeenCalledTimes(2);
    });

    it("fails where the next run can't read the chat", async () => {
      sentFromDraft.mockRejectedValueOnce(new Error("unreadable"));
      const { sending } = send("draft-1");
      await expect(sending).rejects.toBeInstanceOf(LinkClosedError);
      expect(call).toHaveBeenCalledOnce();
    });

    it("fails without asking where it came from no draft", async () => {
      await expect(send().sending).rejects.toBeInstanceOf(LinkClosedError);
      expect(sentFromDraft).not.toHaveBeenCalled();
    });
  });
});
