import { type } from "@orpc/server";
import { AsyncLocalStorage } from "node:async_hooks";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { base } from "../../../rpc/base";
import { appConnectionsInbox } from "./inbox/app-connections";
import { browserInbox } from "./inbox/browser";
import { controlInbox } from "./inbox/control";
import { type InboxHandlers } from "./inbox/handlers";
import { hostSetupInbox } from "./inbox/host-setup";
import { mainStateInbox } from "./inbox/main-state";
import { schedulesInbox } from "./inbox/schedules";
import { settingsInbox } from "./inbox/settings";
import { tabHostInbox } from "./inbox/tab-host";

const handlers = {
  ...appConnectionsInbox,
  ...browserInbox,
  ...controlInbox,
  ...hostSetupInbox,
  ...mainStateInbox,
  ...schedulesInbox,
  ...settingsInbox,
  ...tabHostInbox,
};

type Handlers = typeof handlers;

/** One message main tells the host, named by `type`, as its handler takes it. */
export type InboxMessage = {
  [K in keyof Handlers]: { type: K } & Parameters<Handlers[K]>[0];
}[keyof Handlers];

/**
 * What main does with a message told before the workspace started: `drop`
 * it, or have it `wait`, applied once the workspace starts in main's own
 * process, and at once by a run of the host process main has linked, before
 * its start. So no `wait` message's handler may need the started workspace:
 * main's answers wait for the batches before them, and the start waits for
 * main's answers. Each message was a direct call into the workspace, and
 * keeps what that call did before the start:
 *
 * | Message                     | Before start | Why                                                                 |
 * | --------------------------- | ------------ | ------------------------------------------------------------------- |
 * | `accountSignedIn`           | drop         | Published to no one: no session waits on a sign-in before the start |
 * | `videoProviderConnected`    | drop         | Published to no one, as `accountSignedIn`                           |
 * | `noteConnection`            | wait         | Kept in the list of drops, which needs no workspace                 |
 * | `setWorkspaceInFront`       | wait         | Kept as whether a window is in front, which the lookers read        |
 * | `lookAgainAtBundledMacApps` | drop         | Nothing to look again at: no Mac app is looked at before the start  |
 * | `notePageDownload`          | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePageOpenedTab`         | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePageRefusedPicker`     | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePersonUsedTab`         | drop         | Threw, reading the workspace config, and noted nothing              |
 * | `openTabGuest`              | drop         | Main tells only a started run, and waits for the next between runs  |
 * | `programSearchPath`         | wait         | The PATH programs run with, which the start reads                   |
 * | `scheduledChatsResume`      | drop         | No schedule runs before the start, so there is nothing to wake      |
 * | `applyServedAppCatalog`     | wait         | The served directory was used whether the workspace had started     |
 * | `mainState`                 | wait         | Main's state the host reads, which it has none of until this        |
 * | `mainStateChanged`          | wait         | Changes to `mainState`, which apply only after it                   |
 */
export const inboxBeforeStart = {
  accountSignedIn: "drop",
  applyServedAppCatalog: "wait",
  lookAgainAtBundledMacApps: "drop",
  mainState: "wait",
  mainStateChanged: "wait",
  noteConnection: "wait",
  notePageDownload: "drop",
  notePageOpenedTab: "drop",
  notePageRefusedPicker: "drop",
  notePersonUsedTab: "drop",
  openTabGuest: "drop",
  programSearchPath: "wait",
  scheduledChatsResume: "drop",
  setWorkspaceInFront: "wait",
  videoProviderConnected: "drop",
} as const satisfies Record<InboxMessage["type"], "drop" | "wait">;

/** Captures a message that failed through `context`'s config, with its type. */
function captureIn(
  context: WorkspaceRPCContext,
): (error: unknown, messageType: string) => void {
  return (error, messageType) => {
    context.workspaceConfig.captureException(error, {
      area: "inbox",
      data: { type: messageType },
    });
  };
}

/**
 * Applies `messages` to the running workspace one at a time, in the order
 * main sent them, each after the one before it has finished. Each message
 * stands alone: one that fails, or that the host has no handler for, is
 * captured with its type (through `context` unless `capture` is given), and
 * the rest still apply.
 */
export async function applyInbox(
  messages: readonly { type: string }[],
  context: WorkspaceRPCContext,
  byType: InboxHandlers = handlers,
  capture: (error: unknown, messageType: string) => void = captureIn(context),
): Promise<void> {
  for (const message of messages) {
    try {
      const handle = byType[message.type];
      if (!handle) {
        throw new Error(`The host has no inbox for "${message.type}"`);
      }
      // The message's own `type` chose its handler, which TypeScript cannot
      // tie to the message's fields.
      await handle(message as never, context);
    } catch (error) {
      capture(error, message.type);
    }
  }
}

/**
 * Applies a batch's `messages` as `applyInbox` does, in the host, where
 * they may arrive before the workspace has started and `context` cannot
 * capture yet: then the rest still apply, and the first failure it could
 * not capture is thrown once they have, so main captures it.
 */
async function applyBatchMessages(
  messages: readonly { type: string }[],
  context: WorkspaceRPCContext,
  byType: InboxHandlers,
): Promise<void> {
  const capture = captureIn(context);
  let uncaptured: { error: unknown } | undefined;
  await applyInbox(messages, context, byType, (error, messageType) => {
    try {
      capture(error, messageType);
    } catch {
      uncaptured ??= { error };
    }
  });
  if (uncaptured) {
    throw uncaptured.error;
  }
}

/**
 * A batch main posts to the host over its link: the messages told in one
 * tick, numbered `seq` from 1 in each run of the host.
 */
export interface InboxBatch {
  messages: InboxMessage[];
  seq: number;
}

/**
 * Batches applied strictly in `seq` order, whatever order they arrive in:
 * one that arrives after a gap is held until the batches before it have
 * applied. A batch already applied or held is ignored, so main may post a
 * number again with no messages where posting it failed. Answers from main
 * wait on `applied` (`inbox-barrier.ts`).
 */
function inboxInSeqOrder() {
  let appliedSeq = 0;
  const held = new Map<
    number,
    {
      apply: () => Promise<void>;
      reject: (error: unknown) => void;
      resolve: () => void;
    }
  >();
  const waiting = new Set<{ resolve: () => void; seq: number }>();
  /** The seq of the batch whose messages are being applied, through everything its handlers start. */
  const applying = new AsyncLocalStorage<number>();
  let draining = false;

  const drain = async () => {
    if (draining) {
      return;
    }
    draining = true;
    for (
      let next = held.get(appliedSeq + 1);
      next;
      next = held.get(appliedSeq + 1)
    ) {
      const seq = appliedSeq + 1;
      held.delete(seq);
      try {
        await applying.run(seq, next.apply);
        next.resolve();
      } catch (error) {
        next.reject(error);
      }
      appliedSeq = seq;
      for (const waiter of waiting) {
        if (waiter.seq <= appliedSeq) {
          waiting.delete(waiter);
          waiter.resolve();
        }
      }
    }
    draining = false;
  };

  return {
    /**
     * Settles once every batch up to `seq` has applied. A call made while a
     * batch's own messages apply waits for nothing: the batch it would wait
     * for may be the one applying, which is waiting on that call. Work that
     * batch started (a timer, a stream) keeps its seq after it has applied,
     * and waits as any other call does from then.
     */
    applied(seq: number): Promise<void> {
      const startedBy = applying.getStore();
      if (
        seq <= appliedSeq ||
        (startedBy !== undefined && startedBy > appliedSeq)
      ) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        waiting.add({ resolve, seq });
      });
    },
    /** Applies batch `seq` with `apply` once those before it have; settles as it does. */
    post(seq: number, apply: () => Promise<void>): Promise<void> {
      if (seq <= appliedSeq || held.has(seq)) {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        held.set(seq, { apply, reject, resolve });
        void drain();
      });
    },
  };
}

/** This process's inbox from main, in the order main numbered its batches. */
const inOrder = inboxInSeqOrder();

/**
 * Settles once this process's inbox has applied every batch up to `seq`
 * (`inboxInSeqOrder`'s `applied`).
 */
export function whenInboxApplied(seq: number): Promise<void> {
  return inOrder.applied(seq);
}

/**
 * Applies `batch` in this process's inbox once every batch numbered before
 * it has applied (`inboxInSeqOrder`), its messages as `applyInbox` does.
 */
export function applyInboxBatch(
  batch: { messages: readonly { type: string }[]; seq: number },
  context: WorkspaceRPCContext,
  byType: InboxHandlers = handlers,
): Promise<void> {
  return inOrder.post(batch.seq, () =>
    applyBatchMessages(batch.messages, context, byType),
  );
}

/**
 * What main tells the host one way, in the order it said it: as a list,
 * applied at once, where the workspace runs in main's own process; as a
 * numbered batch over the host's link, applied in `seq` order.
 */
export const inbox = {
  post: base
    .input(type<InboxMessage[] | InboxBatch>())
    .handler(({ context, input }) =>
      Array.isArray(input)
        ? applyInbox(input, context)
        : applyInboxBatch(input, context),
    ),
};
