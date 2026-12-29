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
 * that went.
 *
 * A send from a draft that met the end of the host's run (`LinkClosedError`)
 * may have stored its message first, and then it was sent: the session, read
 * from the next run, says which.
 */
export function createMessageInOrderOptions(
  options?: Parameters<
    typeof rpcClient.workspace.message.create.mutationOptions
  >[0],
) {
  return {
    ...rpcClient.workspace.message.create.mutationOptions(options),
    mutationFn: async (input: CreateMessageInput) => {
      if (input.sessionId) {
        await openings.get(input.sessionId);
      }
      try {
        return await rpcClient.workspace.message.create.call(input);
      } catch (error) {
        const { fromDraft, id, sessionId } = input;
        if (
          error instanceof LinkClosedError &&
          fromDraft !== undefined &&
          sessionId !== undefined &&
          (await isSentFromDraft({ draftId: fromDraft, id, sessionId }))
        ) {
          return { sessionId: StoreId.SessionSchema.parse(sessionId) };
        }
        throw error;
      }
    },
  };
}

/**
 * Whether the session has a message from the draft; not where it can't be
 * read. Asked again of the next run where the one asked ends before it says.
 */
async function isSentFromDraft(
  input: Parameters<typeof rpcClient.workspace.message.sentFromDraft.call>[0],
): Promise<boolean> {
  for (;;) {
    try {
      return await rpcClient.workspace.message.sentFromDraft.call(input);
    } catch (error) {
      if (!(error instanceof LinkClosedError)) {
        return false;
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
