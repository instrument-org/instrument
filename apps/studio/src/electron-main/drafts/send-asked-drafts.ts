import { isFreshAsk, SEND_FRESH_MS } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/electron";

import {
  claimTook,
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
} from "@/shared/drafts";

import { type AskedDraftCarries } from "./asked-draft-carries";
import { logger } from "../lib/electron-logger";

/**
 * A draft to send, with what it carries besides its folder: its chat, the draft it is, its words, and for a draft
 * that opens a chat of its own, the project the new chat is filed under.
 */
export interface AskedReply extends AskedDraftCarries {
  chatId: ChatId;
  draftId: string;
  projectId?: string;
  words: string;
}

/** The drafts being sent now, by id. */
const inFlight = new Set<string>();

/** Whether a draft another device asked for is being sent now, which gives it back itself where that fails. */
export function isSendingAskedDraft(draftId: string): boolean {
  return inFlight.has(draftId);
}

/**
 * Sends each draft another device asked this one to send: one whose `send`
 * is this device's id, which a phone's Send writes, since a phone cannot run
 * the agent. A reply names the computer that last worked in its chat; a
 * draft that opens a chat of its own names the computer that last wrote the
 * chat list. It is sent as a window sends one: a new chat made first
 * (`startChat`), then the draft claimed for its chat and the message written
 * naming the draft, which marks it sent, so it is finished, taken back or
 * offered again exactly as a window's is (`lib/drafts/send.ts`).
 *
 * A draft with a part this computer can't send for the person (`carries`)
 * is not sent in part: its ask is dropped, and it waits for them whole.
 *
 * A new chat sent this way is shown on this computer (`showChat`) once its
 * message is written, so the person finds it here when they come back.
 *
 * An ask that is not fresh (`isFreshAsk`, a reply asked for longer ago
 * than `SEND_FRESH_MS`, which is left in its chat's box for the person to
 * send or not), or a send that fails, drops the ask and
 * leaves the reply waiting in the box like any other, so a reply is sent
 * by this computer at most once and never long after it was written. A
 * failed send that may have written its message all the same
 * (`mayBeSent`) leaves the draft on its way, for main to settle by what its
 * chat has once a run of the host answers (`settleSends`).
 */
export function startSendingAskedDrafts({
  apply,
  carries,
  deviceId,
  mayBeSent,
  now = Date.now,
  send,
  showChat,
  startChat,
  watch,
}: {
  /** Changes the drafts, as a window's ops would. */
  apply: (ops: DraftOp[]) => void;
  /** What the draft's message carries besides its words and folder; nothing where some of it can't go from here. */
  carries: (draft: Draft) => Promise<AskedDraftCarries | undefined>;
  deviceId: string;
  /** Whether a send that failed with `error` may have written its message first, as the run of the host it reached ended. */
  mayBeSent: (error: unknown) => boolean;
  now?: () => number;
  /**
   * Writes the draft's message into its chat, which starts the agent's turn;
   * made again where the run of the host it reached ended under it, which
   * writes one message all the same.
   */
  send: (reply: AskedReply) => Promise<void>;
  /** Puts a chat a draft opened where the person will find it, taking nothing they are on away. */
  showChat: (chatId: ChatId) => void;
  /** Makes the chat a draft of its own opens, from its first words. */
  startChat: (words: string) => Promise<ChatId>;
  /** Hears the drafts as they are and at each change; answers the stop. */
  watch: (listener: (snapshot: DraftsSnapshot) => void) => () => void;
}): () => void {
  /** The drafts as last heard, which a claim's own change reaches before `apply` returns. */
  let latest: Draft[] = [];
  const log = logger.scope("sendAskedDrafts");

  const sendOne = async (draft: Draft) => {
    // Out of the store's own telling of a change, which this answers.
    await Promise.resolve();
    let carried: AskedDraftCarries | undefined;
    try {
      carried = await carries(draft);
    } catch (error) {
      log.warn(`Could not read what ${draft.id} carries`, error);
    }
    if (carried === undefined) {
      log.warn(`Left ${draft.id}, with something only the person can send`);
      apply([{ id: draft.id, type: "release" }]);
      return;
    }
    let chatId: ChatId;
    try {
      chatId = draft.chatId ?? (await startChat(draft.words));
    } catch (error) {
      log.warn(`Could not start the chat ${draft.id} asked for`, error);
      apply([{ id: draft.id, type: "release" }]);
      return;
    }
    const at = now();
    apply([{ at, chatId, id: draft.id, type: "claim", words: draft.words }]);
    // Claimed elsewhere meanwhile (a window's Send, another computer): that
    // send is the draft's message, so this one writes nothing.
    if (
      !claimTook(
        latest.find((each) => each.id === draft.id),
        { at, chatId },
      )
    ) {
      log.warn(`Left ${draft.id}, already on its way`);
      return;
    }
    try {
      await send({
        ...carried,
        chatId,
        draftId: draft.id,
        ...(draft.chatId === undefined && draft.projectId
          ? { projectId: draft.projectId }
          : {}),
        words: draft.words,
      });
    } catch (error) {
      log.warn(
        `Could not send the reply ${draft.id} asked of this computer`,
        error,
      );
      if (!mayBeSent(error)) {
        apply([{ id: draft.id, type: "release" }]);
      }
      return;
    }
    if (draft.chatId === undefined) {
      try {
        showChat(chatId);
      } catch (error) {
        log.warn(`Could not show the chat ${draft.id} opened`, error);
      }
    }
  };

  const dropAsk = async (draft: Draft) => {
    await Promise.resolve();
    apply([{ id: draft.id, type: "release" }]);
  };

  return watch(({ drafts }) => {
    latest = drafts;
    for (const draft of drafts) {
      if (
        draft.send?.stage !== "asked" ||
        draft.send.device !== deviceId ||
        inFlight.has(draft.id)
      ) {
        continue;
      }
      inFlight.add(draft.id);
      const fresh = isFreshAsk(draft.updatedAt, now(), SEND_FRESH_MS);
      const empty =
        draft.words.trim() === "" &&
        !draft.inFolder?.length &&
        !draft.asks?.length;
      void (fresh && !empty ? sendOne(draft) : dropAsk(draft)).finally(() => {
        inFlight.delete(draft.id);
      });
    }
  });
}
