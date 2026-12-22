import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

import {
  followBrowserAgentActivity,
  isDrivenByWorkingAgent,
  lastBrowserAgentActivity,
} from "./workspace-browser";

/** What the workspace says of the agents' activity, one answer at a time. */
const said = vi.hoisted(() => {
  const answers: [string, number][][] = [];
  let wake: (() => void) | undefined;
  return {
    async *activity() {
      for (;;) {
        const next = answers.shift();
        if (next === undefined) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        yield next;
      }
    },
    say(answer: [string, number][]) {
      answers.push(answer);
      wake?.();
    },
  };
});
vi.mock(import("../lib/workspace-host-client"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Only the activity stream is read of the host here, so the cast spares
  // the test a whole client.
  whenHostReady: () =>
    Promise.resolve({
      internal: {
        browser: { live: { agentActivity: () => said.activity() } },
      },
    } as never),
}));
vi.mock("./log", () => ({ log: { error: vi.fn() } }));

const nextTask = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

describe("the in-app browser's view of the agents' work", () => {
  it("answers no agent is at work before the workspace started", async () => {
    expect(
      await isDrivenByWorkingAgent(browserTargetOf(StoreId.newTabId())),
    ).toBe(false);
  });

  it("answers each guest's last agent activity as the workspace last said", async () => {
    const page = browserTargetOf(StoreId.newTabId());
    followBrowserAgentActivity();
    expect(lastBrowserAgentActivity(page)).toBeUndefined();

    said.say([[page, 100]]);
    await nextTask();
    expect(lastBrowserAgentActivity(page)).toBe(100);

    said.say([]);
    await nextTask();
    expect(lastBrowserAgentActivity(page)).toBeUndefined();
  });
});
