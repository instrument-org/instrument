import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { WorkspaceNotStartedError } from "../../workspace-not-started-error";
import { type InboxHandlers } from "./inbox/handlers";

/** The inbox module afresh, so each test's batches are numbered from 1. */
async function freshInbox() {
  vi.resetModules();
  return await import("./inbox");
}

/** A context that captures into `captured`. */
function capturingContext(captured: unknown[]): WorkspaceRPCContext {
  return {
    // Only `captureException` is read where a message fails.
    workspaceConfig: {
      captureException: (error: unknown) => {
        captured.push(error);
      },
    } as unknown as WorkspaceRPCContext["workspaceConfig"],
    // Nothing here reads the actor.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

/** What the host's context is before the workspace has started: reading it throws. */
const notStarted: WorkspaceRPCContext = {
  get workspaceConfig(): never {
    throw new WorkspaceNotStartedError();
  },
  get workspaceRef(): never {
    throw new WorkspaceNotStartedError();
  },
};

const applied: string[] = [];
const noting: InboxHandlers = {
  note: (message: { says: string }) => {
    applied.push(message.says);
  },
};

/** A message the `noting` handlers keep the words of. */
function note(says: string): { says: string; type: string } {
  return { says, type: "note" };
}

beforeEach(() => {
  applied.length = 0;
});

describe("the host's inbox from main", () => {
  it("holds a batch that arrives after a gap until the one before it has applied", async () => {
    const { applyInboxBatch } = await freshInbox();
    const context = capturingContext([]);

    await applyInboxBatch({ messages: [note("one")], seq: 1 }, context, noting);
    let thirdApplied = false;
    const third = applyInboxBatch(
      { messages: [note("three")], seq: 3 },
      context,
      noting,
    ).then(() => {
      thirdApplied = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(applied).toEqual(["one"]);
    expect(thirdApplied).toBe(false);

    await applyInboxBatch({ messages: [note("two")], seq: 2 }, context, noting);
    await third;
    expect(applied).toEqual(["one", "two", "three"]);

    // A number posted again is ignored, as where main posted it again after it failed.
    await applyInboxBatch({ messages: [], seq: 2 }, context, noting);
    expect(applied).toEqual(["one", "two", "three"]);
  });

  it("takes a numbered batch from main's link in order, and a list as it comes", async () => {
    const { inbox } = await freshInbox();
    const { call } = await import("@orpc/server");
    const { dropsBetween, resetConnectionDrops } =
      await import("../../connection-drops");
    resetConnectionDrops();
    const context = capturingContext([]);

    const ended = call(
      inbox.post,
      {
        messages: [{ at: 20, connected: true, type: "noteConnection" }],
        seq: 2,
      },
      { context },
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(dropsBetween(0, 100)).toEqual([]);
    await call(
      inbox.post,
      {
        messages: [{ at: 10, connected: false, type: "noteConnection" }],
        seq: 1,
      },
      { context },
    );
    await ended;
    expect(dropsBetween(0, 100)).toEqual([{ end: 20, start: 10 }]);

    await call(
      inbox.post,
      [{ at: 30, connected: false, type: "noteConnection" }],
      { context },
    );
    expect(dropsBetween(0, 100)).toEqual([
      { end: 20, start: 10 },
      { start: 30 },
    ]);
  });

  it("lets a call a batch's own message makes past the barrier, which would wait on that batch", async () => {
    const { applyInboxBatch, whenInboxApplied } = await freshInbox();
    const context = capturingContext([]);
    const asking: InboxHandlers = {
      ...noting,
      // As a handler that calls main, whose answer is stamped with a batch
      // main posted after this one.
      ask: async () => {
        await whenInboxApplied(2);
        applied.push("answered");
      },
    };

    const first = applyInboxBatch(
      { messages: [{ type: "ask" }], seq: 1 },
      context,
      asking,
    );
    const second = applyInboxBatch(
      { messages: [note("two")], seq: 2 },
      context,
      asking,
    );
    await Promise.all([first, second]);
    expect(applied).toEqual(["answered", "two"]);
  });

  it("holds a call that work a batch started makes once that batch has applied", async () => {
    const { applyInboxBatch, whenInboxApplied } = await freshInbox();
    const context = capturingContext([]);
    let later: Promise<void> | undefined;
    const starting: InboxHandlers = {
      ...noting,
      // As a handler that starts a timer, whose callback later calls main.
      start: () => {
        later = new Promise<void>((resolve) => {
          setImmediate(resolve);
        }).then(async () => {
          await whenInboxApplied(2);
          applied.push("answered");
        });
      },
    };

    await applyInboxBatch(
      { messages: [{ type: "start" }], seq: 1 },
      context,
      starting,
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(applied).toEqual([]);
    await applyInboxBatch({ messages: [note("two")], seq: 2 }, context, noting);
    await later;
    expect(applied).toEqual(["two", "answered"]);
  });

  it("holds an answer outside the inbox until its batch has applied", async () => {
    const { applyInboxBatch, whenInboxApplied } = await freshInbox();
    const context = capturingContext([]);

    const answered = whenInboxApplied(1).then(() => {
      applied.push("answered");
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(applied).toEqual([]);
    await applyInboxBatch({ messages: [note("one")], seq: 1 }, context, noting);
    await answered;
    expect(applied).toEqual(["one", "answered"]);
  });

  it("applies the rest of a batch that arrives before the workspace starts, then throws what it could not capture", async () => {
    const { applyInboxBatch } = await freshInbox();
    const failing: InboxHandlers = {
      ...noting,
      fails: () => {
        throw new Error("no such tab");
      },
    };

    await expect(
      applyInboxBatch(
        {
          messages: [{ type: "fails" }, note("after"), { type: "fails" }],
          seq: 1,
        },
        notStarted,
        failing,
      ),
    ).rejects.toThrow("no such tab");
    expect(applied).toEqual(["after"]);

    // Once it can, a failure is captured and the batch applies as usual.
    const captured: unknown[] = [];
    await applyInboxBatch(
      {
        messages: [{ type: "fails" }, note("later")],
        seq: 2,
      },
      capturingContext(captured),
      failing,
    );
    expect(applied).toEqual(["after", "later"]);
    expect(captured).toEqual([new Error("no such tab")]);
  });
});
