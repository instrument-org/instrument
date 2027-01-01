import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { publisher } from "../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { recordingWorkspace } from "../test/helpers/recording-workspace";

const ids = vi.hoisted(() => ({ listed: [] as string[] }));
/** A chat whose read waits until the test lets it end, as one kept only in the cloud. */
const stuck = vi.hoisted(() => ({
  id: undefined as string | undefined,
  release: undefined as (() => void) | undefined,
}));
/** The chats with a schedule, each paused, by the one time it runs. */
const scheduled = vi.hoisted(() => new Map<string, string>());
/** The chats whose read finds no row to show. */
const rowless = vi.hoisted(() => new Set<string>());

vi.mock("./chat/chat-records", () => ({
  listChatIds: () => ids.listed,
}));
vi.mock("./chat/chats", () => ({
  knownAppSlugs: vi.fn(async () => new Set<string>()),
  listedChats: vi.fn(
    async (
      _workspace: unknown,
      read: readonly ChatId[],
      _apps?: Set<string>,
      onRow?: (id: ChatId, row: unknown) => void,
    ) => {
      const rowOf = (id: ChatId) => ({
        archived: false,
        id,
        schedule: scheduled.has(id)
          ? {
              paused: true,
              rule: { start: scheduled.get(id), timeZone: "UTC" },
            }
          : undefined,
        sessionId: id,
      });
      const stuckId = stuck.id;
      if (read.some((id) => id === stuckId)) {
        for (const id of read.filter((each) => each !== stuckId)) {
          onRow?.(id, rowOf(id));
        }
        await new Promise<void>((resolve) => {
          stuck.release = resolve;
        });
      }
      return new Map(
        read.filter((id) => !rowless.has(id)).map((id) => [id, rowOf(id)]),
      );
    },
  ),
}));
vi.mock(import("./record-folders"), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveChat: (id: string) =>
    ids.listed.includes(id) ? ChatIdSchema.parse(id) : undefined,
}));
vi.mock("./host-events", () => ({
  appListChanges: vi.fn((signal: AbortSignal | undefined) =>
    publisher.subscribe("app.updated", { signal }),
  ),
}));

const { followChatFacts } = await import("./agent-facts");

describe("whether the workspace has a scheduled chat while a chat's files won't read", () => {
  afterEach(() => {
    stuck.id = undefined;
    stuck.release = undefined;
    scheduled.clear();
    rowless.clear();
    vi.useRealTimers();
  });

  /** What was said of a scheduled chat before the stuck chat's read ended, and last. */
  async function saidAroundStuckRead() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    ids.listed = ["a", "b", "c"];
    stuck.id = "b";
    const controller = new AbortController();
    onTestFinished(() => {
      controller.abort();
    });
    const said: unknown[] = [];
    void followChatFacts(
      recordingWorkspace(),
      ({ any }) => said.push(any),
      controller.signal,
    );
    await vi.advanceTimersByTimeAsync(2000);
    const before = said.splice(0);

    stuck.id = undefined;
    stuck.release?.();
    await vi.waitFor(() => {
      expect(said.at(-1)).toBeTypeOf("boolean");
    });
    return { before: [...new Set(before)], last: said.at(-1) };
  }

  it("says none only once every chat is read", async () => {
    scheduled.set("b", "2099-01-05T08:00:00");

    expect(await saidAroundStuckRead()).toEqual({
      before: ["not read"],
      last: true,
    });
  });

  it("says none once the last chat still being read comes in with no row", async () => {
    rowless.add("b");

    expect(await saidAroundStuckRead()).toEqual({
      before: ["not read"],
      last: false,
    });
  });
});

it("says no chat is scheduled once a paused one's last run time passes", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T14:59:00Z") });
  const controller = new AbortController();
  onTestFinished(() => {
    controller.abort();
    scheduled.clear();
    vi.useRealTimers();
  });
  ids.listed = ["reminder"];
  scheduled.set("reminder", "2026-12-07T15:00:00");
  const said: unknown[] = [];
  void followChatFacts(
    recordingWorkspace(),
    ({ any }) => said.push(any),
    controller.signal,
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect(said.at(-1)).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(said.at(-1)).toBe(false);
});
