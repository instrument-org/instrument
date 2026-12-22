import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { type WrittenOn } from "./transcript-message";
import { carriesOn, isAside, type Turn, type TurnStep } from "./turns-of";

type VideoOutcome = SessionMessageDataPart.VideoOutcome;

/** How long after the chat is told of a clip the reply that brings it can take to begin. */
const BEGINS_WITHIN_MS = 10_000;

/**
 * The reply a clip came with has said nothing yet, so the clip is not drawn
 * there: it waits for the words it goes under. `by` is when a reply that has
 * not begun is given up on, which is the app closed before it could.
 */
interface Arriving {
  by?: Date;
}

/** Where a turn's videos stand, for the spaces its calls asked for and the clips that came in it. */
export interface TurnVideos {
  /** The clips that came in this turn are not to be drawn yet. */
  arriving?: Arriving;
  /** The computer they were asked for on, where the chat's records say. */
  askedOn?: WrittenOn;
  /**
   * What the chat was told of each video the turn asked for, by its call.
   * `isBelow` once the chat had moved on by then: the clip is drawn in the
   * reply it came with, in the turn `toldIn`, and its space points there.
   */
  came: Record<
    string,
    {
      arriving?: Arriving;
      isBelow: boolean;
      outcome: VideoOutcome;
      toldIn: StoreId.Message;
    }
  >;
  /** The reply it is part of is the chat's last. */
  isInLastReply: boolean;
  /** What came in this turn that no space above takes, so it is drawn here, in the shape its call asked for. */
  landed: { aspectRatio?: string; outcome: VideoOutcome }[];
}

/**
 * Where each video of a session is drawn, by turn, for the turns that have
 * any. A clip fills the space it was asked for in while that reply is still
 * going: a wake carries on the reply that asked, and a message the person
 * sends ends it, which leaves the clip to the reply that brings it.
 */
export function turnVideosOf(
  turns: readonly Turn[],
): Map<StoreId.Message, TurnVideos> {
  let lastReply = 0;
  const replies = new Map<Turn, number>();
  const asked = new Map<
    string,
    { aspectRatio: string | undefined; reply: number }
  >();
  const told = new Map<
    string,
    {
      arriving: Arriving | undefined;
      outcome: VideoOutcome;
      reply: number;
      turn: StoreId.Message;
    }
  >();
  for (const [index, turn] of turns.entries()) {
    const before = turns[index - 1];
    if (before && !carriesOn(turn, before)) {
      lastReply += 1;
    }
    replies.set(turn, lastReply);
    for (const { metadata, video } of videoCallsOf(turn)) {
      asked.set(metadata.id, {
        aspectRatio: video?.aspectRatio,
        reply: lastReply,
      });
    }
    for (const outcome of turn.videoOutcomes ?? []) {
      told.set(outcome.id, {
        arriving: arrivingIn(turn),
        outcome,
        reply: lastReply,
        turn: turn.id,
      });
    }
  }

  const found = new Map<StoreId.Message, TurnVideos>();
  let askedOn: { reply: number; writtenOn: WrittenOn } | undefined;
  for (const turn of turns) {
    const reply = replies.get(turn) ?? 0;
    const message = turn.opener?.message;
    if (message?.role === "user" && message.writtenOn) {
      askedOn = { reply, writtenOn: message.writtenOn };
    }
    const calls = videoCallsOf(turn);
    const outcomes = turn.videoOutcomes ?? [];
    if (calls.length === 0 && outcomes.length === 0) {
      continue;
    }
    const came: TurnVideos["came"] = {};
    for (const { metadata } of calls) {
      const news = told.get(metadata.id);
      if (news) {
        came[metadata.id] = {
          ...(news.arriving && { arriving: news.arriving }),
          isBelow: news.reply !== reply,
          outcome: news.outcome,
          toldIn: news.turn,
        };
      }
    }
    const arriving = arrivingIn(turn);
    found.set(turn.id, {
      ...(arriving && { arriving }),
      ...(askedOn?.reply === reply && { askedOn: askedOn.writtenOn }),
      came,
      isInLastReply: reply === lastReply,
      landed: outcomes.flatMap((outcome) => {
        const call = asked.get(outcome.id);
        return call?.reply === reply
          ? []
          : [
              {
                ...(call?.aspectRatio !== undefined && {
                  aspectRatio: call.aspectRatio,
                }),
                outcome,
              },
            ];
      }),
    });
  }
  return found;
}

/** Whether the clips a turn was handed wait for its words. */
function arrivingIn(turn: Turn): Arriving | undefined {
  if (!turn.videoOutcomes?.some(({ status }) => status === "made")) {
    return undefined;
  }
  if (turn.phase === "working") {
    return turn.rows.some((row) => row.kind === "videos") ? undefined : {};
  }
  return turn.rows.every(isAside)
    ? { by: new Date(turn.startedAt.getTime() + BEGINS_WITHIN_MS) }
    : undefined;
}

/** The calls a turn draws a space for. */
function videoCallsOf(turn: Turn): TurnStep[] {
  return turn.rows.flatMap((row) =>
    row.kind === "video-spaces" ? row.steps : [],
  );
}
