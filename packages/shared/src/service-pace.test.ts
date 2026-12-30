import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createServicePace,
  HeldTooLongError,
  type PaceRequest,
  type ServicePace,
} from "./service-pace";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

/** Runs `work` once `ms` has passed on the fake clock. */
const after = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A service that runs `room` requests at once and refuses the rest, `lag`
 * after each arrives, asking for five seconds.
 */
function service({ room, takes = 200 }: { room: number; takes?: number }) {
  const seen = { finished: 0, most: 0, refused: 0 };
  const state = { room, running: 0 };
  /** One request, sent at the pace until it is taken, answering once it ends. */
  const call = async (pace: ServicePace, request: PaceRequest = {}) => {
    let turn: number | undefined;
    for (;;) {
      const place = await pace.enter({ ...request, turn });
      await after(5);
      if (state.running >= state.room) {
        seen.refused += 1;
        place.refused({ waitMs: () => 5000, why: "too-many-at-once" });
        turn = place.turn;
        continue;
      }
      state.running += 1;
      seen.most = Math.max(seen.most, state.running);
      await after(takes);
      state.running -= 1;
      seen.finished += 1;
      place.taken();
      place.leave();
      return;
    }
  };
  return { call, seen, state };
}

/** Requests by name on one pace, with the order they went out in. */
function named(pace: ServicePace) {
  const order: string[] = [];
  const places = new Map<string, Awaited<ReturnType<ServicePace["enter"]>>>();
  return {
    ask: async (name: string, request?: PaceRequest) => {
      const place = await pace.enter(request);
      order.push(name);
      places.set(name, place);
    },
    order,
    place: (name: string) => {
      const place = places.get(name);
      if (!place) {
        throw new Error(`${name} has not gone`);
      }
      return place;
    },
  };
}

/** A pace the service has just refused, with `running` of ours at work. */
async function fullPace(running: number) {
  const pace = createServicePace({ learnsRoom: true });
  const { ask, order, place } = named(pace);
  for (let index = 0; index <= running; index += 1) {
    await ask(`first${index}`);
    if (index < running) {
      place(`first${index}`).taken();
    }
  }
  place(`first${running}`).refused({
    waitMs: () => 5000,
    why: "too-many-at-once",
  });
  order.length = 0;
  return { ask, order, pace, place };
}

describe("a service that refuses too many at once", () => {
  it("finishes a burst of forty with a handful refused", async () => {
    const { call, seen } = service({ room: 8 });
    const pace = createServicePace({ learnsRoom: true });

    const calls = Promise.all(Array.from({ length: 40 }, () => call(pace)));
    await vi.advanceTimersByTimeAsync(1500);
    await calls;

    expect(seen).toEqual({ finished: 40, most: 8, refused: 4 });
  });

  it("uses the rest of the room once another device lets go of it", async () => {
    const { call, seen, state } = service({ room: 1, takes: 1000 });
    const pace = createServicePace({ learnsRoom: true });

    const calls = Promise.all(Array.from({ length: 40 }, () => call(pace)));
    await vi.advanceTimersByTimeAsync(4000);
    expect(seen.most).toBe(1);
    state.room = 20;
    await vi.advanceTimersByTimeAsync(12_000);
    await calls;

    expect(seen.most).toBeGreaterThan(8);
    expect(seen.refused).toBeLessThan(8);
  });

  it("sends the next as soon as one of ours ends, and no sooner", async () => {
    const { ask, order, place } = await fullPace(2);
    void ask("next");
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toEqual([]);

    place("first0").leave();
    await settle();

    expect(order).toEqual(["next"]);
  });

  it("tries one more once the time it asked for is up", async () => {
    const { ask, order, place } = await fullPace(2);
    void ask("a");
    void ask("b");
    await vi.advanceTimersByTimeAsync(4999);
    expect(order).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual(["a"]);

    place("a").taken();
    await settle();
    expect(order).toEqual(["a", "b"]);
  });

  it("counts the tries refused in a row while some of ours run", async () => {
    const { ask, place } = await fullPace(1);
    const counts: number[] = [];
    for (const name of ["a", "b", "c"]) {
      void ask(name);
      await vi.advanceTimersByTimeAsync(5000);
      place(name).refused({
        waitMs: (inARow) => {
          counts.push(inARow);
          return 5000;
        },
        why: "too-many-at-once",
      });
    }
    expect(counts).toEqual([2, 3, 4]);

    place("first0").leave();
    void ask("d");
    await vi.advanceTimersByTimeAsync(5000);
    place("d").refused({
      waitMs: (inARow) => {
        counts.push(inARow);
        return 5000;
      },
      why: "too-many-at-once",
    });
    expect(counts.at(-1)).toBe(1);
  });

  it("sends an urgent request past the others' refusal, and holds it for its own", async () => {
    const { ask, order, place } = await fullPace(2);
    void ask("work");
    void ask("decision", { urgent: true });
    await settle();
    expect(order).toEqual(["decision"]);

    place("decision").refused({
      waitMs: () => 5000,
      why: "too-many-at-once",
    });
    void ask("again", { turn: place("decision").turn, urgent: true });
    await settle();
    expect(order).toEqual(["decision"]);

    // The place one of ours frees is the urgent one's first.
    place("first0").leave();
    await settle();
    expect(order).toEqual(["decision", "again"]);
  });

  it("does not wait for the answer to a request that is slow to give one", async () => {
    const pace = createServicePace({ learnsRoom: true });
    const { ask, order } = named(pace);
    for (const name of ["a", "b", "c", "d", "e"]) {
      void ask(name);
    }
    await vi.advanceTimersByTimeAsync(4999);
    expect(order).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toHaveLength(5);
  });

  it("forgets what it learned after a minute with nothing running", async () => {
    const { ask, order, place } = await fullPace(1);
    place("first0").leave();
    await vi.advanceTimersByTimeAsync(60_001);

    for (const name of ["a", "b", "c", "d"]) {
      void ask(name);
    }
    await settle();

    expect(order).toEqual(["a", "b", "c", "d"]);
  });
});

describe("the line", () => {
  it("serves the queues in turn, and in each those that go ahead first", async () => {
    const { ask, order, place } = await fullPace(1);
    void ask("a-task1", { key: "a" });
    void ask("a-task2", { key: "a" });
    void ask("b1", { key: "b" });
    void ask("a-reply", { ahead: true, key: "a" });
    void ask("decision", { urgent: true });
    await settle();
    for (const name of ["decision", "first0", "a-reply", "b1", "a-task1"]) {
      place(name).leave();
      await settle();
    }

    expect(order).toEqual(["decision", "a-reply", "b1", "a-task1", "a-task2"]);
  });

  it("gives a refused request its turn back", async () => {
    const { ask, order, place } = await fullPace(1);
    void ask("a1", { key: "a" });
    void ask("a2", { key: "a" });
    void ask("b1", { key: "b" });
    place("first0").leave();
    await settle();
    const { turn } = place("a1");
    place("a1").refused({ waitMs: () => 5000, why: "too-many-at-once" });
    void ask("a1 again", { key: "a", turn });
    await vi.advanceTimersByTimeAsync(5000);

    expect(order).toEqual(["a1", "a1 again"]);
  });

  it("lets go of a request whose signal aborts, with its reason", async () => {
    const { ask, order, place } = await fullPace(1);
    const stop = new AbortController();
    const stopped = ask("stopped", { signal: stop.signal });
    void ask("next");
    stop.abort(new Error("stopped"));
    await expect(stopped).rejects.toThrow("stopped");

    place("first0").leave();
    await settle();

    expect(order).toEqual(["next"]);
  });
});

describe("a service that refuses too many lately", () => {
  it("holds every request for the time asked, then lets one go first", async () => {
    const { ask, order, place } = named(createServicePace());
    await ask("refused");
    place("refused").refused({ waitMs: () => 20_000, why: "too-many-lately" });
    void ask("a");
    void ask("b");
    void ask("c");
    await vi.advanceTimersByTimeAsync(19_999);
    expect(order).toEqual(["refused"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual(["refused", "a"]);

    place("a").taken();
    await settle();
    expect(order).toEqual(["refused", "a", "b", "c"]);
  });

  it("holds only the kind of request it refused", async () => {
    const { ask, order, place } = named(createServicePace());
    await ask("work");
    place("work").refused({ waitMs: () => 20_000, why: "too-many-lately" });
    void ask("more work");
    void ask("decision", { urgent: true });
    await settle();
    expect(order).toEqual(["work", "decision"]);
  });

  it("fails a request the hold outlasts, and keeps no hold past a minute", async () => {
    const pace = createServicePace();
    const { ask, order, place } = named(pace);
    await ask("refused");
    place("refused").refused({
      waitMs: () => 3_600_000,
      why: "too-many-lately",
    });

    await expect(pace.enter({ longestHoldMs: 45_000 })).rejects.toThrow(
      new HeldTooLongError(3_600_000),
    );
    void ask("patient");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(order).toEqual(["refused", "patient"]);
  });
});
