import type { WebContents } from "electron";

import { withResolvers } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isAgentInput,
  sendingAgentKeys,
  sendingAgentMouse,
} from "./agent-input";

const guest = () => ({}) as WebContents;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("isAgentInput", () => {
  it("takes a press heard as an agent's is sent for the agent's, and one while the page is yet to answer for the person's", async () => {
    const wc = guest();
    const answer = withResolvers<void>();
    const during: boolean[] = [];
    const sent = sendingAgentMouse(wc, { press: true }, () => {
      during.push(isAgentInput(wc, "mouseDown", true));
      return answer.promise;
    });

    expect(during).toEqual([true]);
    expect(isAgentInput(wc, "mouseDown", true)).toBe(false);
    answer.resolve();
    await sent;
  });

  it("takes every press for the agent's after one main did not hear as it was sent, until the page answers", async () => {
    const wc = guest();
    const answer = withResolvers<void>();
    const sent = sendingAgentMouse(wc, { press: true }, () => answer.promise);

    expect(isAgentInput(wc, "mouseDown", true)).toBe(true);
    answer.resolve();
    await sent;
    expect(isAgentInput(wc, "mouseDown", true)).toBe(false);
  });

  it("stops waiting for such a press where the page never answers", () => {
    const wc = guest();
    void sendingAgentMouse(wc, { press: true }, () => new Promise(() => {}));

    vi.advanceTimersByTime(5000);

    expect(isAgentInput(wc, "mouseDown", true)).toBe(false);
  });

  it("keeps an agent's input to the page it went to", () => {
    const wc = guest();
    const other = guest();
    const during = sendingAgentKeys(wc, () => [
      isAgentInput(wc, "keyDown", true),
      isAgentInput(other, "keyDown", true),
    ]);

    expect(during).toEqual([true, false]);
    expect(isAgentInput(wc, "keyDown", true)).toBe(false);
  });

  // Chromium makes a tap's gestures and the end of a scroll itself, outside
  // the call that sent the agent's command.
  it.each(["gestureTap", "mouseWheel"] as const)(
    "goes by the guard for a %s",
    (type) => {
      expect(isAgentInput(guest(), type, true)).toBe(true);
      expect(isAgentInput(guest(), type, false)).toBe(false);
    },
  );
});
