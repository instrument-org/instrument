import { type StoreId } from "../../schemas/store-id";
import { errorOutcomeOf } from "./error-outcome";
import { type StepError } from "./step-error";
import { type Turn } from "./turns-of";

/** An error behind a reply that its transcript shows no card for. */
export interface ReplyError extends StepError {
  /** How long after the person's message it began. */
  afterMs: number;
  /** How long what failed took, once that is known. */
  lastedMs?: number;
  messageId: StoreId.Message;
  /** The call that failed; absent where the request to the model did. */
  partId?: StoreId.Part;
}

const lasted = (from: Date | undefined, to: Date | undefined) =>
  from && to ? { lastedMs: Math.max(0, to.getTime() - from.getTime()) } : {};

/**
 * Every error behind the reply these turns make, oldest first: requests to the
 * model that failed with no card to say so, and calls that went wrong. A stop
 * is no error, whoever asked for it.
 */
export function replyErrorsOf(turns: readonly Turn[]): ReplyError[] {
  const start = turns[0]?.startedAt.getTime() ?? 0;
  return turns.flatMap((turn) => {
    const onCards = new Set(
      turn.rows.flatMap((row) =>
        row.kind === "error" &&
        (row.draws === "card" || row.draws === "cut-off")
          ? [row.message.id]
          : [],
      ),
    );
    return turn.replies.flatMap((message, index): ReplyError[] => {
      const { createdAt, endedAt, error, finishedAt } = message.metadata;
      const calls = message.parts.flatMap((part): ReplyError[] => {
        if (part.type !== "step" || !part.error) {
          return [];
        }
        const from = part.metadata.startedAt ?? part.metadata.createdAt;
        return [
          {
            ...part.error,
            afterMs: from.getTime() - start,
            ...lasted(part.metadata.startedAt, part.metadata.endedAt),
            messageId: message.id,
            partId: part.metadata.id,
          },
        ];
      });
      const isStop = error?.kind === "aborted" && error.reason !== "timeout";
      if (!error || isStop || onCards.has(message.id)) {
        return calls;
      }
      const cause = errorOutcomeOf(message, {
        isLive: false,
        lastMessageId: undefined,
        next: turn.replies[index + 1],
      })?.cause;
      const status = "statusCode" in error ? error.statusCode : undefined;
      return [
        ...calls,
        {
          afterMs: createdAt.getTime() - start,
          asked: message.metadata.modelId,
          ...lasted(createdAt, endedAt ?? finishedAt),
          messageId: message.id,
          said: error.message.slice(0, 300),
          title: `${cause ?? "Request failed"}${status === undefined ? "" : ` (${status})`}`,
        },
      ];
    });
  });
}
