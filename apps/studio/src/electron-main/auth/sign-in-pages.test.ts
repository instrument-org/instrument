import { afterEach, expect, it, vi } from "vitest";

import {
  expectSignIn,
  signInPending,
} from "@/electron-main/browser-view/history-intents";

import { endSignIn, listenForSignIn, receiveSignIn } from "./sign-in-pages";

const callbackAddress = "http://127.0.0.1:49200/auth/callback/app";
const stops: AbortController[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop.abort();
  }
});

/** The host listening for the sign-in `id`, past the address it comes back to. */
async function listen(id: string) {
  const stop = new AbortController();
  stops.push(stop);
  const heard = listenForSignIn({ callbackAddress, id }, stop.signal)[
    Symbol.asyncIterator
  ]();
  expect((await heard.next()).value).toEqual({ callbackAddress });
  return { heard, stop };
}

const back = (query: string) => receiveSignIn(new URLSearchParams(query));

const connected = {
  kind: "connected",
  opensIn: "app",
  service: { name: "Linear" },
} as const;

it("hands the host what the browser came back with once, and the browser the page the host says", async () => {
  const { heard, stop } = await listen("one");
  const other = await listen("other");
  expectSignIn("one", "https://linear.app/authorize?state=one");
  expect(signInPending("one")).toBe(true);

  // Through the relay, which puts the port in front.
  const first = back("state=49200.one&code=c&scope=read");
  const second = back("state=one&code=again");

  expect(await heard.next()).toEqual({
    done: false,
    value: { returned: { code: "c", scope: "read" } },
  });
  // The tab's next page is the person's own history again.
  expect(signInPending("one")).toBe(false);
  // Heard until the host stops, so a host that crashes now is noticed too.
  const ended = vi.fn();
  const end = heard.next().then(ended);
  endSignIn("one", connected);
  expect(await Promise.all([first, second])).toEqual([connected, connected]);
  expect(ended).not.toHaveBeenCalled();
  stop.abort();
  await end;
  expect(ended).toHaveBeenCalledWith({ done: true, value: undefined });

  other.stop.abort();
  expect((await other.heard.next()).done).toBe(true);
});

it("tells a browser its sign-in is over where nobody listens, or stops listening first", async () => {
  expect(await back("state=gone&code=c")).toEqual({ kind: "expired" });
  expect(await back("code=c")).toEqual({ kind: "expired" });

  const { stop } = await listen("one");
  const waiting = back("state=one&code=c");
  // The host's run ended, or the app was disconnected, before it answered.
  stop.abort();
  expect(await waiting).toEqual({ kind: "expired" });
  expect(await back("state=one&code=c")).toEqual({ kind: "expired" });
});
