import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";

const ids = vi.hoisted(() => ({ listed: [] as string[] }));
/** A chat whose read waits until the test lets it end, as one kept only in the cloud. */
const stuck = vi.hoisted(() => ({
  id: undefined as string | undefined,
  release: undefined as (() => void) | undefined,
}));
/** The chats with a schedule, paused so no rule needs reading. */
const scheduled = vi.hoisted(() => new Set<string>());
/** The chats whose read finds no row to show. */
const rowless = vi.hoisted(() => new Set<string>());

vi.mock("../chat/chat-records", () => ({
  listChatIds: () => ids.listed,
}));
vi.mock("../chat/chats", () => ({
  knownAppSlugs: vi.fn(async () => new Set<string>()),
  listedChats: vi.fn(
    async (
      read: readonly ChatId[],
      _apps?: Set<string>,
      onRow?: (id: ChatId, row: unknown) => void,
    ) => {
      const rowOf = (id: ChatId) => ({
        archived: false,
        id,
        schedule: scheduled.has(id) ? { paused: true } : undefined,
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
vi.mock(import("../record-folders"), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveChat: (id: string) =>
    ids.listed.includes(id) ? ChatIdSchema.parse(id) : undefined,
}));
vi.mock("../host-events", () => ({
  appListChanges: vi.fn((signal: AbortSignal | undefined) =>
    publisher.subscribe("app.updated", { signal }),
  ),
}));

const { liveHasScheduledChats } = await import("./has-scheduled-chats");

describe("whether the workspace has a scheduled chat while a chat's files won't read", () => {
  afterEach(() => {
    stuck.id = undefined;
    stuck.release = undefined;
    scheduled.clear();
    rowless.clear();
    vi.useRealTimers();
  });

  it("says none only once every chat is read", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    ids.listed = ["a", "b", "c"];
    scheduled.add("b");
    stuck.id = "b";
    const controller = new AbortController();
    onTestFinished(() => {
      controller.abort();
    });
    const has = liveHasScheduledChats(controller.signal);
    const first = has.next();
    await vi.advanceTimersByTimeAsync(2000);

    stuck.id = undefined;
    stuck.release?.();
    expect(await first).toEqual({ done: false, value: true });
  });

  it("says none once the last chat still being read comes in with no row", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    ids.listed = ["a", "b", "c"];
    rowless.add("b");
    stuck.id = "b";
    const controller = new AbortController();
    onTestFinished(() => {
      controller.abort();
    });
    const has = liveHasScheduledChats(controller.signal);
    const first = has.next();
    await vi.advanceTimersByTimeAsync(2000);

    stuck.id = undefined;
    stuck.release?.();
    expect(await first).toEqual({ done: false, value: false });
  });
});
