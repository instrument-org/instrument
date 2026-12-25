import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { type MapChanges } from "@instrument-org/workspace/workspace-host-protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Changes = MapChanges<string, number>;

/** Each stream of the agents' activity main opened, which a test says changes into or breaks. */
const said = vi.hoisted(() => {
  const opened: {
    fail: (error: Error) => void;
    say: (changes: Changes) => void;
  }[] = [];
  return {
    open() {
      const waiting: ({ changes: Changes } | { error: Error })[] = [];
      let wake: (() => void) | undefined;
      const tell = (next: (typeof waiting)[number]) => {
        waiting.push(next);
        wake?.();
      };
      opened.push({
        fail: (error) => {
          tell({ error });
        },
        say: (changes) => {
          tell({ changes });
        },
      });
      return (async function* () {
        for (;;) {
          const next = waiting.shift();
          if (next === undefined) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            continue;
          }
          if ("error" in next) {
            throw next.error;
          }
          yield next.changes;
        }
      })();
    },
    opened,
  };
});

/**
 * The running workspace's browser calls, where a test has one; none has
 * started otherwise. `linkClosed` makes the error a call in flight on a run
 * that ended meets, of the link the client loaded.
 */
const running = vi.hoisted(() => ({
  browser: undefined as
    | undefined
    | { isDrivenByWorkingAgent: () => Promise<boolean> },
  linkClosed: (): Error => new Error("The client has not loaded"),
  /** The run `whenHostReady` settles with. */
  run: undefined as unknown,
}));

vi.mock(import("../lib/workspace-host-client"), async (importOriginal) => {
  const original = await importOriginal();
  const { LinkClosedError } =
    await import("@instrument-org/workspace/workspace-host-link");
  running.linkClosed = () => new LinkClosedError();
  return {
    ...original,
    // Only the browser's calls are made of the host here.
    hostClientNow: () =>
      running.browser
        ? ({ internal: { browser: running.browser } } as never)
        : original.hostClientNow(),
    whenHostReady: () => Promise.resolve(running.run as never),
  };
});
vi.mock(import("../lib/electron-logger"), async (importOriginal) => ({
  ...(await importOriginal()),
  createScopedLogger: () => logged as never,
}));
const logged = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn() }));

/**
 * A run of the host process, whose activity stream is all that is read of
 * it here, so the cast spares the test a whole client.
 */
const newRun = () =>
  ({
    internal: {
      browser: {
        live: { agentActivity: () => Promise.resolve(said.open()) },
      },
    },
  }) as never;

/** The module afresh, so each test follows the activity from its own start. */
const workspaceBrowser = () => import("./workspace-browser");

const newPage = () => browserTargetOf(StoreId.newTabId());

beforeEach(() => {
  vi.resetModules();
  said.opened.length = 0;
  running.browser = undefined;
  running.run = newRun();
  logged.error.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the in-app browser's view of the agents' work", () => {
  it("answers no agent is at work before the workspace started", async () => {
    const { isDrivenByWorkingAgent } = await workspaceBrowser();
    expect(await isDrivenByWorkingAgent(newPage())).toBe(false);
  });

  it("answers no agent is at work once the run a call was in flight on ended", async () => {
    const { isDrivenByWorkingAgent } = await workspaceBrowser();
    running.browser = {
      isDrivenByWorkingAgent: () => Promise.reject(running.linkClosed()),
    };
    expect(await isDrivenByWorkingAgent(newPage())).toBe(false);
  });

  it("answers each guest's last agent activity as the workspace said it, whole and then in changes", async () => {
    const { followBrowserAgentActivity, lastBrowserAgentActivity } =
      await workspaceBrowser();
    const page = newPage();
    const other = newPage();
    followBrowserAgentActivity();
    expect(lastBrowserAgentActivity(page)).toBeUndefined();
    await vi.waitFor(() => {
      expect(said.opened).toHaveLength(1);
    });
    const [stream] = said.opened;

    stream?.say({ entries: [[page, 100]], whole: true });
    await vi.waitFor(() => {
      expect(lastBrowserAgentActivity(page)).toBe(100);
    });

    stream?.say({ entries: [[other, 200]], whole: false });
    await vi.waitFor(() => {
      expect(lastBrowserAgentActivity(other)).toBe(200);
    });
    expect(lastBrowserAgentActivity(page)).toBe(100);

    stream?.say({ entries: [[page, null]], whole: false });
    await vi.waitFor(() => {
      expect(lastBrowserAgentActivity(page)).toBeUndefined();
    });
    expect(lastBrowserAgentActivity(other)).toBe(200);
  });

  it("follows the agents' activity again after its stream fails, from the workspace's whole answer", async () => {
    vi.useFakeTimers();
    const { followBrowserAgentActivity, lastBrowserAgentActivity } =
      await workspaceBrowser();
    const before = newPage();
    const after = newPage();
    followBrowserAgentActivity();
    await vi.advanceTimersByTimeAsync(0);
    said.opened[0]?.say({ entries: [[before, 100]], whole: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(lastBrowserAgentActivity(before)).toBe(100);

    said.opened[0]?.fail(new Error("port closed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(said.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(said.opened).toHaveLength(2);

    said.opened[1]?.say({ entries: [[after, 200]], whole: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(lastBrowserAgentActivity(after)).toBe(200);
    expect(lastBrowserAgentActivity(before)).toBeUndefined();
  });

  it("follows the agents' activity on the next run at once, once its stream ended with its run", async () => {
    vi.useFakeTimers();
    const { followBrowserAgentActivity, lastBrowserAgentActivity } =
      await workspaceBrowser();
    const page = newPage();
    followBrowserAgentActivity();
    await vi.advanceTimersByTimeAsync(0);
    said.opened[0]?.say({ entries: [[page, 100]], whole: true });
    await vi.advanceTimersByTimeAsync(0);

    running.run = newRun();
    said.opened[0]?.fail(running.linkClosed());
    await vi.advanceTimersByTimeAsync(0);
    expect(said.opened).toHaveLength(2);
    expect(logged.error).not.toHaveBeenCalled();

    said.opened[1]?.say({ entries: [[page, 300]], whole: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(lastBrowserAgentActivity(page)).toBe(300);
  });
});
