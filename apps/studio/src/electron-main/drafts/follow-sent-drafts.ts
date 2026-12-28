import { type DraftOp } from "@/shared/drafts";

import { type AgentReader } from "../lib/follow-agent";

/**
 * How long a send takes at the most to reach the workspace that is up, once
 * the files it waits for are copied: a draft claimed longer ago whose message
 * is in no chat was never sent.
 */
const SEND_ARRIVES_MS = 60_000;

/**
 * Settles the drafts sent from this computer by what the workspace says of
 * each: its message is written, which keeps the draft on its way until the
 * turn it started ends; the turn ended, which finishes it; or the message
 * will not be sent or was taken back, and the draft is the person's again.
 *
 * What happened while no stream of the workspace's word was open was told to
 * no one, so each time one opens the drafts are settled by what the chats
 * have (`settle`, `settleSends`). A draft claimed since `claimedBefore` is
 * never given back then, since its message may still be on its way: since
 * the run before ended, or a little before the opening in a run still up.
 * The first opening gives nothing back, since the launch settles what it
 * found itself.
 */
export function draftsReader({
  apply,
  settle,
}: {
  /** Changes the drafts, as a window's ops would. */
  apply: (ops: DraftOp[]) => void;
  settle: (claimedBefore: number) => Promise<unknown>;
}): AgentReader {
  let hasOpened = false;
  let runEndedAt: number | undefined;
  return {
    ended: () => {
      runEndedAt = Date.now();
    },
    news: (news) => {
      if (news.type === "messageWritten" && news.draft !== undefined) {
        const { carried, id } = news.draft;
        apply([{ carried, id, messageId: news.messageId, type: "sent" }]);
      } else if (news.type === "messageTakenBack") {
        apply([{ id: news.draft, type: "release" }]);
      } else if (news.type === "turnEnded" && news.draftsAnswered.length > 0) {
        apply(news.draftsAnswered.map((id) => ({ id, type: "finish" })));
      }
    },
    opened: () => {
      const claimedBefore = hasOpened
        ? (runEndedAt ?? Date.now() - SEND_ARRIVES_MS)
        : Number.NEGATIVE_INFINITY;
      hasOpened = true;
      runEndedAt = undefined;
      void settle(claimedBefore);
    },
    what: "the drafts sent from this computer",
  };
}
