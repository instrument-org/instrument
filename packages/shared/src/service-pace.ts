/**
 * How fast this process's requests reach one service, learned from what the
 * service refuses and from nothing else: no limit of any service is written
 * down here, so one that changes its limits needs no change to the app.
 *
 * A service refuses for two reasons, and each has its own answer.
 *
 * - `too-many-lately`: every request holds for as long as the service asked,
 *   then one goes first and the others follow once it is taken.
 * - `too-many-at-once`: only a request ending makes room. As many run as the
 *   service was running when it refused, and the next goes as soon as one of
 *   ours ends. Others may be using the rest of the room (another computer on
 *   the account), so once the time the service asked for is up, one more is
 *   tried, and the pace grows again if it is taken.
 *
 * A pace that `learnsRoom` also feels its way before any refusal: no more
 * than `TRIED_AT_ONCE` requests go out past what the service has shown it
 * runs, so a burst of forty finds the limit by a few refusals.
 *
 * Enter only where the request is sent, never around something that ends at
 * one: a caller with a place that waits for another can deadlock.
 */
export interface ServicePace {
  /**
   * Resolves once the request may go out. Rejects with the signal's reason if
   * it aborts first, or with `HeldTooLongError`, and leaves the line.
   */
  enter: (request?: PaceRequest) => Promise<Place>;
  /** A place for a request that waits for nothing; what it is told still counts. */
  enterNow: () => Place;
}

export interface PaceRequest {
  /** Goes ahead of the requests in its queue that are not `ahead`. */
  ahead?: boolean;
  /** The queue it waits in. Queues are served in turn. */
  key?: string;
  /** The longest hold it waits out; a longer one fails it at once. */
  longestHoldMs?: number;
  signal?: AbortSignal;
  /** The `turn` of the place a refusal took from it, so it keeps its turn. */
  turn?: number;
  /**
   * Someone waits on the answer: it goes ahead of every queue. A service may
   * keep room for such requests, so the refusal of another kind of request
   * does not hold it, nor its own time to wait the others.
   */
  urgent?: boolean;
}

/** One request's place among those running; ends by `leave` or `refused`. */
export interface Place {
  /** The request ended, however it did. */
  leave: () => void;
  /** The service refused the request, which was not carried out. Returns when its hold ends. */
  refused: (refusal: PaceRefusal) => number;
  /** The service took the request, which may still be running. */
  taken: () => void;
  turn: number;
}

export interface PaceRefusal {
  /** How long the service asked to wait, given how many refusals this makes in a row. */
  waitMs: (inARow: number) => number;
  why: "too-many-at-once" | "too-many-lately";
}

/** A request that was not sent, since the service asked for a longer wait than it takes. */
export class HeldTooLongError extends Error {
  constructor(readonly leftMs: number) {
    super("The service asked for a longer wait than the request takes");
    this.name = "HeldTooLongError";
  }
}

/** The longest hold kept, so a service that asks for hours is still tried again. */
const MAX_HOLD_MS = 60_000;

/** A request with no answer after this long was taken: a refusal comes back well within it. */
const ANSWER_MS = 5000;

/** How many requests go out past what the service has shown it runs. */
const TRIED_AT_ONCE = 4;

/** With nothing running for this long, what was learned of the room is out of date. */
const FORGET_AFTER_MS = 60_000;

interface Hold {
  /** When the service said to come back, which may be past `until`. */
  asked: number;
  /** Set while one request finds out whether the hold is over. */
  hasFirst: boolean;
  /** Refusals in a row, each after waiting the one before it out. */
  inARow: number;
  until: number;
}

type Lane = "queued" | "urgent";

interface Waiter {
  ahead: boolean;
  giveUpAt: number;
  go: (place: Place) => void;
  key: string;
  lane: Lane;
  refuse: (error: Error) => void;
  turn: number;
}

export function createServicePace({
  learnsRoom = false,
}: { learnsRoom?: boolean } = {}): ServicePace {
  const holds: Partial<Record<Lane, Hold>> = {};
  const urgent: Waiter[] = [];
  /** The queues by key, in the order they are served next. */
  const queues = new Map<string, Waiter[]>();
  let lastTurn = 0;
  let running = 0;
  /** The most the service has shown it runs at once. */
  let proven = 0;
  /** Set while a refusal for too many at once stands, with when to try one more. */
  let full:
    | undefined
    | {
        /** Tries refused in a row, each after waiting the one before it out. */
        inARow: number;
        until: number;
        /** An urgent request was refused too, so no room is kept for its kind. */
        urgentToo: boolean;
      };
  /** Refusals for too many at once so far. */
  let timesFull = 0;
  let quietSince = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;

  /** When a request of the lane may go: now or before, a time, or never until something ends. */
  function opensAt(lane: Lane, now: number): number {
    const hold = holds[lane];
    if (hold && hold.until > now) {
      return hold.until;
    }
    if (hold?.hasFirst) {
      return Infinity;
    }
    if (!learnsRoom) {
      return now;
    }
    const isTrying =
      full && (full.until <= now || (lane === "urgent" && !full.urgentToo));
    const past = full ? (isTrying ? 1 : 0) : TRIED_AT_ONCE;
    if (running < proven + past) {
      return now;
    }
    return full && !isTrying ? full.until : Infinity;
  }

  function next(lane: Lane): undefined | Waiter {
    if (lane === "urgent") {
      return urgent.shift();
    }
    const first = queues.entries().next();
    if (first.done) {
      return undefined;
    }
    const [key, waiters] = first.value;
    const waiter = waiters.shift();
    // To the back, behind every other queue's next request.
    queues.delete(key);
    if (waiters.length > 0) {
      queues.set(key, waiters);
    }
    return waiter;
  }

  function endHold(lane: Lane, hold: Hold | undefined) {
    if (hold && holds[lane] === hold) {
      holds[lane] = undefined;
    }
  }

  function placeFor(lane: Lane, turn: number): Place {
    const sentAt = Date.now();
    const hold = holds[lane];
    running += 1;
    const level = running;
    const timesFullBefore = timesFull;
    let isTaken = false;
    let isOver = false;
    const taken = () => {
      clearTimeout(answer);
      if (isTaken || isOver) {
        return;
      }
      isTaken = true;
      endHold(lane, hold);
      // One sent before a refusal says nothing of the room since, and an
      // urgent one may have gone into room the service keeps for its kind.
      const saysOfRoom =
        timesFull === timesFullBefore && !(full && lane === "urgent");
      if (saysOfRoom && level > proven) {
        proven = level;
        full = undefined;
      }
      pump();
    };
    const isAfterHold = hold !== undefined && hold.until <= sentAt;
    const answer =
      learnsRoom || isAfterHold ? setTimeout(taken, ANSWER_MS) : undefined;
    const end = () => {
      clearTimeout(answer);
      isOver = true;
      running -= 1;
      quietSince = Date.now();
    };
    return {
      leave: () => {
        if (isOver) {
          return;
        }
        end();
        // One that failed some other way says nothing of the hold, so the
        // others are let go to find out for themselves.
        if (!isTaken && isAfterHold) {
          endHold(lane, hold);
        }
        pump();
      },
      refused: ({ waitMs, why }) => {
        const now = Date.now();
        if (isOver) {
          return now;
        }
        end();
        let until: number;
        if (why === "too-many-at-once") {
          if (isAfterHold) {
            endHold(lane, hold);
          }
          timesFull += 1;
          proven = running;
          // While some of ours run, one of them ending says there is room
          // sooner than another try would.
          const inARow =
            full && running > 0
              ? full.inARow + (full.until <= sentAt ? 1 : 0)
              : 1;
          until = now + Math.min(waitMs(inARow), MAX_HOLD_MS);
          full = {
            inARow,
            until,
            urgentToo:
              lane === "urgent" ||
              (full !== undefined && full.until > now && full.urgentToo),
          };
        } else {
          const last = holds[lane];
          // Requests out together are refused together, which is one
          // refusal, and one that ended long ago says nothing of this one.
          const current =
            last && last.until + MAX_HOLD_MS >= sentAt ? last : undefined;
          const inARow = current
            ? current.inARow + (current.until <= sentAt ? 1 : 0)
            : 1;
          const wait = waitMs(inARow);
          until = Math.max(
            now + Math.min(wait, MAX_HOLD_MS),
            current?.until ?? 0,
          );
          holds[lane] = {
            asked: Math.max(now + wait, current?.asked ?? 0),
            hasFirst: false,
            inARow,
            until,
          };
        }
        pump();
        return until;
      },
      taken,
      turn,
    };
  }

  /** Lets every request go that may, and wakes for the next that will. */
  function pump() {
    clearTimeout(wake);
    wake = undefined;
    const now = Date.now();
    let nextAt = Infinity;
    for (const lane of ["urgent", "queued"] as const) {
      const hold = holds[lane];
      if (hold && hold.until > now) {
        for (const waiter of waitingIn(lane)) {
          if (hold.until > waiter.giveUpAt) {
            remove(waiter);
            waiter.refuse(new HeldTooLongError(hold.asked - now));
          }
        }
      }
      while (lane === "urgent" ? urgent.length > 0 : queues.size > 0) {
        const at = opensAt(lane, now);
        if (at > now) {
          nextAt = Math.min(nextAt, at);
          break;
        }
        const waiter = next(lane);
        if (waiter) {
          const place = placeFor(lane, waiter.turn);
          const over = holds[lane];
          if (over) {
            over.hasFirst = true;
          }
          waiter.go(place);
        }
      }
    }
    if (nextAt < Infinity) {
      wake = setTimeout(pump, nextAt - now);
    }
  }

  function waitingIn(lane: Lane): Waiter[] {
    return lane === "urgent" ? [...urgent] : [...queues.values()].flat();
  }

  function add(waiter: Waiter, hadTurn: boolean) {
    if (waiter.lane === "urgent") {
      insert(urgent, waiter);
      return;
    }
    const waiters = queues.get(waiter.key) ?? [];
    insert(waiters, waiter);
    if (hadTurn) {
      // Its queue had its turn, which the refusal gives back.
      const others = [...queues].filter(([key]) => key !== waiter.key);
      queues.clear();
      queues.set(waiter.key, waiters);
      for (const [key, each] of others) {
        queues.set(key, each);
      }
    } else {
      queues.set(waiter.key, waiters);
    }
  }

  function remove(waiter: Waiter) {
    const waiters = waiter.lane === "urgent" ? urgent : queues.get(waiter.key);
    const index = waiters?.indexOf(waiter) ?? -1;
    if (!waiters || index === -1) {
      return;
    }
    waiters.splice(index, 1);
    if (waiter.lane === "queued" && waiters.length === 0) {
      queues.delete(waiter.key);
    }
  }

  return {
    enter: ({
      ahead = false,
      key = "",
      longestHoldMs = Infinity,
      signal,
      turn,
      urgent: isUrgent = false,
    } = {}) => {
      if (signal?.aborted) {
        return Promise.reject(abortReason(signal));
      }
      if (running === 0 && Date.now() - quietSince > FORGET_AFTER_MS) {
        proven = 0;
        full = undefined;
      }
      return new Promise<Place>((resolve, reject) => {
        let stopListening = () => {};
        const waiter: Waiter = {
          ahead,
          giveUpAt: Date.now() + longestHoldMs,
          go: (place) => {
            stopListening();
            resolve(place);
          },
          key,
          lane: isUrgent ? "urgent" : "queued",
          refuse: (error) => {
            stopListening();
            reject(error);
          },
          turn: turn ?? (lastTurn += 1),
        };
        if (signal) {
          const onAbort = () => {
            remove(waiter);
            reject(abortReason(signal));
          };
          signal.addEventListener("abort", onAbort, { once: true });
          stopListening = () => {
            signal.removeEventListener("abort", onAbort);
          };
        }
        add(waiter, turn !== undefined);
        pump();
      });
    },
    enterNow: () => placeFor("queued", (lastTurn += 1)),
  };
}

/** Puts a waiter among the others by who goes ahead, then by turn. */
function insert(waiters: Waiter[], waiter: Waiter) {
  const index = waiters.findIndex((other) =>
    other.ahead === waiter.ahead ? other.turn > waiter.turn : waiter.ahead,
  );
  waiters.splice(index === -1 ? waiters.length : index, 0, waiter);
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The request was aborted.", "AbortError");
}
