import { rpcClient } from "@/client/rpc/client";
import { LinkClosedError } from "@/client/rpc/host-link";
import { type ChatId, StoreId } from "@instrument-org/workspace/client";
import { noop } from "radashi";

type CreateMessageInput = Parameters<
  typeof rpcClient.workspace.message.create.call
>[0];

/**
 * Each new chat's opening message while it is on its way, by session. A
 * chat's window opens the moment its draft is sent, before the opening
 * message has even left (gathering what the draft was opened over can take
 * seconds), so a message sent from that window would otherwise reach the
 * workspace first and be stored, and answered, ahead of the one it follows.
 */
const openings = new Map<string, Promise<void>>();

/** Settles once this window's sends into a chat so far are over, whichever way each went. */
const sendsSoFar = new Map<ChatId, Promise<void>>();

/**
 * Sends into a chat in the order this window's sends into it were pressed.
 * `send` is called at once, to start on what it waits for (a file being
 * copied, a page being read), and is to hand its message over only after
 * `earlier`, which settles once every send pressed before it is over.
 */
export function sendInOrder<T>(
  chatId: ChatId,
  send: (earlier: Promise<void>) => Promise<T>,
): Promise<T> {
  const earlier = sendsSoFar.get(chatId) ?? Promise.resolve();
  const sent = send(earlier);
  // One given up on before its turn leaves those before it still to go.
  const over = Promise.all([earlier, sent.then(noop, noop)]).then(() => {
    if (sendsSoFar.get(chatId) === over) {
      sendsSoFar.delete(chatId);
    }
  });
  sendsSoFar.set(chatId, over);
  return sent;
}

/**
 * Message options that send a chat's message in its turn among the window's
 * other sends into it ({@link sendInOrder}), from when it is called. For
 * every send into an existing chat with nothing to wait for first; the
 * opening send itself uses the plain options.
 */
export function createMessageOptions(
  options?: Parameters<typeof createMessageInOrderOptions>[0],
) {
  const { mutationFn, ...rest } = createMessageInOrderOptions(options);
  return {
    ...rest,
    mutationFn: (input: CreateMessageInput) =>
      sendInOrder(input.id, async (earlier) => {
        await earlier;
        return mutationFn(input);
      }),
  };
}

/**
 * The same for a send that is in {@link sendInOrder} already: its message
 * goes only once the chat's opening message has gone through, whichever way
 * that went, and one from a draft goes again as {@link sendAcrossRuns} has it.
 */
export function createMessageInOrderOptions({
  claimAgain,
  ...options
}: Parameters<typeof rpcClient.workspace.message.create.mutationOptions>[0] & {
  /** Claims the send's draft again, once main may have given it back (`claimDraftAgainAtom`). */
  claimAgain?: (claim: {
    chatId: ChatId;
    id: string;
    words: string;
  }) => Promise<unknown>;
} = {}) {
  return {
    ...rpcClient.workspace.message.create.mutationOptions(options),
    mutationFn: async (input: CreateMessageInput) => {
      if (input.sessionId) {
        await openings.get(input.sessionId);
      }
      const { fromDraft, id, prompt, sessionId } = input;
      const send = () => rpcClient.workspace.message.create.call(input);
      if (fromDraft === undefined || sessionId === undefined) {
        return await send();
      }
      const sent = await sendAcrossRuns({
        claimAgain:
          claimAgain &&
          (() => claimAgain({ chatId: id, id: fromDraft, words: prompt })),
        isStored: () =>
          rpcClient.workspace.message.sentFromDraft.call({
            draftId: fromDraft,
            id,
            sessionId,
          }),
        send,
      });
      return sent ?? { sessionId: StoreId.SessionSchema.parse(sessionId) };
    },
  };
}

/**
 * Sends a draft's message, and settles what became of it where the host's
 * run ends under the send (`LinkClosedError`), which may have stored it
 * first. The next run says (`isStored`): one stored is sent, answered with
 * nothing, and one that is not goes again, its draft claimed again before,
 * since main gives back the drafts a run ended under. It goes again once: a
 * message two runs end on may be what ends them, and is the person's again.
 */
export async function sendAcrossRuns<T>({
  claimAgain,
  isStored,
  send,
}: {
  /** None for a send that is not made again. */
  claimAgain: (() => Promise<unknown>) | undefined;
  isStored: () => Promise<boolean>;
  send: () => Promise<T>;
}): Promise<T | undefined> {
  for (let isAgain = false; ; isAgain = true) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof LinkClosedError)) {
        throw error;
      }
      // Unread where it can't be read, which says neither.
      const stored = await askAcrossRuns(isStored).catch(() => undefined);
      if (stored) {
        return undefined;
      }
      if (stored === undefined || isAgain || claimAgain === undefined) {
        throw error;
      }
      await claimAgain();
    }
  }
}

/**
 * The answer to `call`, made again on the next run each time the host's run
 * ends before it answers (`LinkClosedError`), until one does or no run
 * follows. For a call that comes to the same made twice.
 */
export async function askAcrossRuns<T>(call: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof LinkClosedError)) {
        throw error;
      }
    }
  }
}

/**
 * Holds every other send into a chat until its opening message settles. The
 * returned function settles it, and is called however the opening ends.
 */
export function holdSendsUntilOpened(sessionId: StoreId.Session): () => void {
  let settle: () => void = noop;
  const opening = new Promise<void>((resolve) => {
    settle = resolve;
  });
  openings.set(sessionId, opening);
  return () => {
    settle();
    if (openings.get(sessionId) === opening) {
      openings.delete(sessionId);
    }
  };
}
