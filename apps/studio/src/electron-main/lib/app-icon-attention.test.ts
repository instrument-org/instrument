import { type ChatId } from "@instrument-org/workspace/electron";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setBadgeCount = vi.fn();
vi.mock("electron", () => ({
  app: { on: vi.fn(), setBadgeCount },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({
    get: (key: string) => key === "appIconBadge",
    onDidChange: vi.fn(),
  }),
}));
vi.mock("./agent-completion-notifications", () => ({
  cardToAnswer: <T>(asks: T[]) => asks[0],
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
  logger: { scope: () => ({ warn: vi.fn() }) },
}));

/** The card each chat waits on, as every run of the workspace reads it. */
const cards = new Map<ChatId, { askedAt: Date; id: string }>();

/** How many runs the tests have made. */
let runs = 0;

/** A run of the workspace's host process: its stream of record changes, until it ends. */
function makeRun() {
  const sent: { id: ChatId; kind: string }[][] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  const calls: ChatId[][] = [];
  const run = {
    calls,
    client: {
      internal: {
        chats: {
          asksRaisedSince: ({ chatIds }: { chatIds: ChatId[] }) => {
            calls.push(chatIds);
            if (run.dying) {
              return Promise.reject(new LinkClosedError());
            }
            return Promise.resolve(
              chatIds.map((chatId) => {
                const card = cards.get(chatId);
                return { asks: card ? [card] : [], chatId };
              }),
            );
          },
        },
        events: {
          recordChanges: () =>
            Promise.resolve(
              (async function* () {
                for (;;) {
                  if (ended) {
                    throw new LinkClosedError();
                  }
                  const batch = sent.shift();
                  if (batch) {
                    yield batch;
                    continue;
                  }
                  await new Promise<void>((resolve) => {
                    wake = resolve;
                  });
                }
              })(),
            ),
        },
      },
    },
    /** Whether a call to the run fails, as one made as it dies does. */
    dying: false,
    run: (runs += 1),
    /** Ends the run, as its closed link does. */
    end() {
      ended = true;
      wake?.();
    },
    push(batch: { id: ChatId; kind: string }[]) {
      sent.push(batch);
      wake?.();
    },
  };
  return run;
}

let started: ReturnType<typeof makeRun> | undefined;
const startWaiters: (() => void)[] = [];

vi.mock("./workspace-host-client", () => ({
  hostClient: () => started?.client,
  isWorkspaceNotStarted: (error: unknown) => error instanceof LinkClosedError,
  whenHostReady: async () => {
    for (;;) {
      if (started) {
        return { client: started.client, run: started.run };
      }
      await new Promise<void>((resolve) => {
        startWaiters.push(resolve);
      });
    }
  },
}));

const { createWaitingChats, startAppIconAttention } =
  await import("./app-icon-attention");

describe("createWaitingChats", () => {
  const first = "2026-12-07-rename-photos" as ChatId;
  const second = "2026-12-07-trip-budget" as ChatId;
  const since = Date.parse("2026-12-08T09:00:00Z");
  const card = (id: string, at: string) => ({ askedAt: new Date(at), id });

  it("calls for attention once per card raised since the app started", () => {
    const chats = createWaitingChats({ since });
    expect(chats.note(first, card("old", "2026-11-10T13:51:58Z"))).toBe(false);
    expect(chats.count).toBe(0);

    expect(chats.note(second, card("new", "2026-12-08T09:05:00Z"))).toBe(true);
    expect(chats.note(second, card("new", "2026-12-08T09:05:00Z"))).toBe(false);
    expect(chats.count).toBe(1);

    expect(chats.note(second, undefined)).toBe(false);
    expect(chats.count).toBe(0);
    expect(chats.note(first, card("next", "2026-12-08T09:10:00Z"))).toBe(true);
    expect(chats.note(first, card("new", "2026-12-08T09:05:00Z"))).toBe(false);
    expect(chats.count).toBe(1);
  });
});

describe("the app icon across runs of the workspace's host process", () => {
  const chat = "2026-12-07-trip-budget" as ChatId;
  const platform = process.platform;

  beforeEach(() => {
    vi.useFakeTimers();
    // The Dock's badge count stands for every platform's badge here.
    Object.defineProperty(process, "platform", { value: "darwin" });
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.useRealTimers();
  });

  it("takes off the badge of a card answered while no run was up, once the next run starts", async () => {
    const settle = () => vi.advanceTimersByTimeAsync(0);
    const first = makeRun();
    started = first;
    startAppIconAttention({ appWindow: () => null });
    await settle();

    cards.set(chat, { askedAt: new Date(Date.now() + 1000), id: "card-1" });
    first.push([{ id: chat, kind: "session" }]);
    await settle();
    expect(setBadgeCount).toHaveBeenLastCalledWith(1);

    started = undefined;
    first.end();
    // Answered on another computer while this one's workspace restarted.
    cards.delete(chat);
    await settle();

    started = makeRun();
    for (const wake of startWaiters.splice(0)) {
      wake();
    }
    await settle();

    expect(setBadgeCount).toHaveBeenLastCalledWith(0);
    started.end();
  });

  it("badges a card whose batch of changes could not be read as the run died, once the next run starts", async () => {
    const settle = () => vi.advanceTimersByTimeAsync(0);
    const other = "2026-12-07-rename-photos" as ChatId;
    const first = makeRun();
    started = first;
    startAppIconAttention({ appWindow: () => null });
    await settle();
    cards.set(other, { askedAt: new Date(Date.now() + 1000), id: "card-4" });
    first.push([{ id: other, kind: "session" }]);
    await settle();
    expect(setBadgeCount).toHaveBeenLastCalledWith(1);

    cards.set(chat, { askedAt: new Date(Date.now() + 1000), id: "card-5" });
    first.dying = true;
    first.push([
      { id: other, kind: "messages" },
      { id: chat, kind: "session" },
    ]);
    await settle();
    expect(setBadgeCount).toHaveBeenLastCalledWith(1);
    started = undefined;
    first.end();
    await settle();

    started = makeRun();
    for (const wake of startWaiters.splice(0)) {
      wake();
    }
    await settle();

    expect(setBadgeCount).toHaveBeenLastCalledWith(2);
    started.end();
    cards.clear();
  });

  it("reads every chat a batch of changes moved in one call to the host", async () => {
    const other = "2026-12-07-rename-photos" as ChatId;
    const run = makeRun();
    started = run;
    startAppIconAttention({ appWindow: () => null });
    await vi.advanceTimersByTimeAsync(0);

    cards.set(chat, { askedAt: new Date(Date.now() + 1000), id: "card-2" });
    cards.set(other, { askedAt: new Date(Date.now() + 1000), id: "card-3" });
    run.push([
      { id: chat, kind: "messages" },
      { id: other, kind: "session" },
      { id: chat, kind: "session" },
    ]);
    await vi.advanceTimersByTimeAsync(0);

    expect(run.calls).toEqual([[chat, other]]);
    expect(setBadgeCount).toHaveBeenLastCalledWith(2);
    run.end();
  });
});
