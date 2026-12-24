import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { appWaitLines } from "../../model-text/notes/app-wait-line";
import {
  AppPausedError,
  appWaitsSince,
  atAppPace,
  resetAppPace,
} from "./app-pace";

const sessionId = StoreId.newSessionId();

beforeEach(() => {
  vi.useFakeTimers();
  resetAppPace();
});

afterEach(() => {
  vi.useRealTimers();
});

const taken = () => Promise.resolve(new Response("ok"));
const tooMany = (retryAfter?: string, body = "slow down") =>
  Promise.resolve(
    new Response(body, {
      headers: retryAfter === undefined ? {} : { "retry-after": retryAfter },
      status: 429,
    }),
  );

function call(
  request: () => Promise<Response>,
  {
    signal,
    slug = "notes",
    waits = true,
  }: { signal?: AbortSignal; slug?: string; waits?: boolean } = {},
) {
  return atAppPace({ sessionId, signal, slug, waits }, async (paced) => {
    const response = await paced.send(request);
    return `${response.status} ${await response.text()}`;
  });
}

/** An app that takes nothing until a time, and what reached it when. */
function appClosedFor(closedMs: number, retryAfter?: string) {
  const start = Date.now();
  const at: number[] = [];
  return {
    at,
    request: () => {
      const now = Date.now() - start;
      at.push(now / 1000);
      return now < closedMs ? tooMany(retryAfter) : taken();
    },
  };
}

describe("atAppPace after a refusal", () => {
  it("holds every call to the app for the time it asked, then lets one go first", async () => {
    const start = Date.now();
    const at: number[] = [];
    const request = async () => {
      const now = Date.now() - start;
      at.push(now / 1000);
      if (now < 30_000) {
        return tooMany("30");
      }
      // oxlint-disable-next-line studio/no-real-wait -- the timers are fake
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return taken();
    };
    const first = call(request);
    await vi.advanceTimersByTimeAsync(1000);
    const later = [call(request), call(request), call(request)];
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await Promise.all([first, ...later])).toEqual(
      Array.from({ length: 4 }, () => "200 ok"),
    );
    expect(at).toEqual([0, 30, 31, 31, 31]);
  });

  it.each([
    ["seconds in the header", () => tooMany("20"), 20],
    [
      "a date in the header",
      () => tooMany(new Date(Date.now() + 20_000).toUTCString()),
      20,
    ],
    [
      "seconds in the body",
      () => tooMany(undefined, '{"retry_after":20,"title":"Error 1015"}'),
      20,
    ],
    ["no time at all", () => tooMany(), 10],
  ])("reads %s", async (_name, refuse, seconds) => {
    vi.setSystemTime(new Date("2026-01-05T10:00:00Z"));
    const start = Date.now();
    let sent = 0;
    const answered = call(() => (sent++ === 0 ? refuse() : taken())).then(
      () => (Date.now() - start) / 1000,
    );
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await answered).toBe(seconds);
  });

  it("counts requests refused together as one refusal", async () => {
    const app = appClosedFor(10_000);
    const calls = [call(app.request), call(app.request), call(app.request)];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await Promise.all(calls)).toEqual(["200 ok", "200 ok", "200 ok"]);
    expect(app.at).toEqual([0, 0, 0, 10, 10, 10]);
  });

  it("hands back the app's own words once a call has no time left to wait", async () => {
    const app = appClosedFor(Infinity, "0");
    const answered = call(app.request);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await answered).toBe("429 slow down");
    // A pause of nothing still backs off, so the app is not asked in a loop.
    expect(app.at).toEqual([0, 0, 20]);
  });

  it("fails a call that would wait too long without sending it", async () => {
    const app = appClosedFor(Infinity, "3600");
    expect(await call(app.request)).toBe("429 slow down");
    await expect(call(app.request)).rejects.toThrow(AppPausedError);
    expect(app.at).toHaveLength(1);
    // An hour's pause is not taken at its word: the app is tried again.
    await vi.advanceTimersByTimeAsync(60_000);
    await call(app.request);
    expect(app.at).toHaveLength(2);
  });

  it("leaves other apps alone", async () => {
    await call(() => tooMany("3600"));
    expect(await call(taken, { slug: "mail" })).toBe("200 ok");
  });

  it("lets the rest go when the first request after a pause is slow or fails", async () => {
    let sent = 0;
    const request = () => {
      sent++;
      return sent === 1
        ? tooMany("10")
        : sent === 2
          ? new Promise<Response>(() => undefined)
          : taken();
    };
    void call(request);
    await vi.advanceTimersByTimeAsync(1000);
    const rest = call(request);
    await vi.advanceTimersByTimeAsync(9000);
    expect(sent).toBe(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await rest).toBe("200 ok");

    resetAppPace();
    await call(() => tooMany("3600"));
    await vi.advanceTimersByTimeAsync(60_000);
    const failed = call(() => Promise.reject(new Error("offline")));
    const next = call(taken);
    await expect(failed).rejects.toThrow("offline");
    expect(await next).toBe("200 ok");
  });

  it("stops waiting when the call is stopped", async () => {
    await call(() => tooMany("40"), { waits: false });
    const stop = new AbortController();
    const waiting = call(taken, { signal: stop.signal });
    await vi.advanceTimersByTimeAsync(1000);
    stop.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
  });

  it("sends a call that skips the wait at once, and gives it the app's answer", async () => {
    const app = appClosedFor(5000, "40");
    expect(await call(app.request, { waits: false })).toBe("429 slow down");
    expect(await call(app.request, { waits: false })).toBe("429 slow down");
    expect(app.at).toEqual([0, 0]);
    // One that is taken shows the pause is over, for the calls waiting too.
    await vi.advanceTimersByTimeAsync(5000);
    expect(await call(app.request, { waits: false })).toBe("200 ok");
    expect(await call(app.request)).toBe("200 ok");
  });
});

describe("atAppPace with many calls", () => {
  it("runs eight to an app at a time, and each once", async () => {
    let running = 0;
    let most = 0;
    const request = async () => {
      running++;
      most = Math.max(most, running);
      // oxlint-disable-next-line studio/no-real-wait -- the timers are fake
      await new Promise((resolve) => setTimeout(resolve, 1000));
      running--;
      return new Response("ok");
    };
    const calls = Promise.all(Array.from({ length: 40 }, () => call(request)));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await calls).toHaveLength(40);
    expect(most).toBe(8);
  });

  it("sends a call that has been in line half a minute rather than failing it", async () => {
    const slow = () => new Promise<Response>(() => undefined);
    for (let n = 0; n < 8; n++) {
      void call(slow);
    }
    const last = call(taken);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await last).toBe("200 ok");
  });

  it("sends nobody early when a call in line is stopped", async () => {
    const release: (() => void)[] = [];
    const held = () =>
      new Promise<Response>((resolve) => {
        release.push(() => {
          resolve(new Response("ok"));
        });
      });
    const running = Array.from({ length: 8 }, () => call(held));
    await vi.advanceTimersByTimeAsync(0);
    const next = vi.fn(taken);
    const waiting = call(next);
    const stop = new AbortController();
    const stopped = call(taken, { signal: stop.signal });
    stop.abort(new Error("stopped"));
    await expect(stopped).rejects.toThrow("stopped");
    await vi.advanceTimersByTimeAsync(0);
    expect(next).not.toHaveBeenCalled();
    release[0]?.();
    expect(await waiting).toBe("200 ok");
    for (const each of release) {
      each();
    }
    await Promise.all(running);
  });
});

describe("appWaitsSince", () => {
  it("sums a session's waits by app and leaves out short ones and other sessions'", async () => {
    const start = Date.now();
    const app = appClosedFor(20_000, "20");
    const other = atAppPace(
      { sessionId: StoreId.newSessionId(), slug: "notes", waits: true },
      (paced) => paced.send(app.request),
    );
    const mine = [call(app.request), call(app.request)];
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all([other, ...mine]);
    await call(taken, { slug: "mail" });
    expect(appWaitsSince(sessionId, start)).toEqual([
      { app: "notes", calls: 2, longestMs: 20_000, why: "paused" },
    ]);
    expect(appWaitsSince(sessionId, Date.now() + 1)).toEqual([]);
  });

  // The exact words the model reads, kept so review shows a change to them.
  it("reads as what waited, why, and how to skip it", () => {
    expect(appWaitLines([])).toEqual([]);
    expect(
      appWaitLines([
        { app: "notes", calls: 4, longestMs: 30_020, why: "paused" },
        { app: "mail", calls: 1, longestMs: 12_000, why: "in-line" },
      ]).join("\n"),
    ).toMatchInlineSnapshot(`
      "4 calls to notes waited up to 30 seconds, because it refused more requests for a while (HTTP 429).
      1 call to mail waited 12 seconds in line, because calls to one app run 8 at a time across every chat and task.
      \`instrument app call --no-wait\` sends one without waiting (in a script, \`instrument.app(slug, wait=False)\` in Python or \`instrument.app(slug, { wait: false })\` in Node)."
    `);
  });
});
