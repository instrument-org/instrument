import { AsyncLocalStorage } from "node:async_hooks";
import { decodeTime, monotonicFactory } from "ulid";
import { z } from "zod";

import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";

const ulid = monotonicFactory();

/**
 * Identifies one agent turn. Minted per `beginTurn` and never persisted: it
 * exists so work started during a turn can prove which turn it belongs to, even
 * after that turn ended and the next one started on the same session.
 */
const TurnIdSchema = z.string().brand("TurnId");

/** The turn a piece of work belongs to, and the session that owns the report. */
export interface TurnContext {
  id: ChatId;
  sessionId: StoreId.Session;
  turnId: TurnId;
}

export type TurnId = z.output<typeof TurnIdSchema>;

/** A task and session. What a caller knows before the turn is looked up. */
export interface TurnKey {
  id: ChatId;
  sessionId: StoreId.Session;
}

const TURN_ID_PREFIX = "trn_";

/** Task and session -> the turn currently running for it, if any. */
const ACTIVE_TURNS = new Map<string, TurnId>();
const TURN_CONTEXT = new AsyncLocalStorage<TurnContext>();

/**
 * Starts a turn and returns its id. `withTurnContext` is the only way a turn's
 * id reaches a caller, so nothing outside a tool call can claim to be in one.
 */
export function beginTurn(turn: TurnKey): TurnId {
  const turnId = TurnIdSchema.parse(`${TURN_ID_PREFIX}${ulid()}`);
  ACTIVE_TURNS.set(turnKey(turn), turnId);
  return turnId;
}

/** Ends the turn for a task and session. Safe to call when none is running. */
export function endTurn(turn: TurnKey): void {
  ACTIVE_TURNS.delete(turnKey(turn));
}

/** When the turn running now for a session began, in ms; undefined with none running. */
export function runningTurnBeganAt(turn: TurnKey): number | undefined {
  const turnId = getActiveTurnId(turn);
  return turnId && decodeTime(turnId.slice(TURN_ID_PREFIX.length));
}

/**
 * The turn the calling code is running under, or undefined outside a tool call.
 * Callers must treat undefined as "do not attribute" rather than falling back
 * to a current-turn lookup: a continuation left over from a finished turn still
 * carries that turn's context, and guessing would bill it to the wrong turn.
 */
export function getTurnContext(): TurnContext | undefined {
  return TURN_CONTEXT.getStore();
}

function turnKey({ id, sessionId }: TurnKey): string {
  return `${id}:${sessionId}`;
}

/**
 * Runs a tool call bound to the turn that owns it.
 *
 * Nested execution keeps the outer turn: a sub-agent spawned by a tool runs on
 * its own session, but its work belongs to the turn the user started, which is
 * the session they have open and the report they will read.
 */
export function withTurnContext<T>(turn: TurnKey, callback: () => T): T {
  const inherited = TURN_CONTEXT.getStore();
  if (inherited) {
    return callback();
  }
  const turnId = getActiveTurnId(turn);
  if (!turnId) {
    // Nothing is tracking this session (a replay, or a tool run outside the
    // agent loop). Leave the store empty so recorders no-op.
    return callback();
  }
  return TURN_CONTEXT.run({ ...turn, turnId }, callback);
}

function getActiveTurnId(turn: TurnKey): TurnId | undefined {
  return ACTIVE_TURNS.get(turnKey(turn));
}

/**
 * What one kind of change tracker keeps for each turn, by chat and session.
 * Keyed by session rather than turn so a turn that never reached its `take`
 * is replaced by the next one on its session; the turn id stored with each is
 * what proves a write is that turn's, since a continuation started during an
 * earlier turn still carries that turn's context.
 */
export class TurnTrackers<T> {
  readonly #turns = new Map<
    string,
    { tracker: T; turnId: TurnId | undefined }
  >();

  /** Starts tracking the turn running now on a session, after `beginTurn`. */
  begin(turn: TurnKey, tracker: T): void {
    this.#turns.set(turnKey(turn), {
      tracker,
      turnId: getActiveTurnId(turn),
    });
  }

  /** The tracker of the turn the calling code runs under, or none when the call has no turn or belongs to an earlier one. */
  current(): T | undefined {
    const context = getTurnContext();
    if (!context) {
      return undefined;
    }
    const entry = this.#turns.get(turnKey(context));
    return entry?.turnId === context.turnId ? entry.tracker : undefined;
  }

  /** Ends tracking a session's turn and answers what it kept. */
  take(turn: TurnKey): T | undefined {
    const key = turnKey(turn);
    const entry = this.#turns.get(key);
    this.#turns.delete(key);
    return entry?.tracker;
  }
}
