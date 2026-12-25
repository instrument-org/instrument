import { type } from "@orpc/server";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { base } from "../../../rpc/base";
import { postInboxBatch } from "../crossing";
import {
  type InboxBatch,
  type InboxMessage,
  type InboxMessageOf,
} from "../protocol";
import { appConnectionsInbox } from "./inbox/app-connections";
import { browserInbox } from "./inbox/browser";
import { controlInbox } from "./inbox/control";
import { type InboxHandlers } from "./inbox/handlers";
import { hostSetupInbox } from "./inbox/host-setup";
import { mainStateInbox } from "./inbox/main-state";
import { schedulesInbox } from "./inbox/schedules";
import { settingsInbox } from "./inbox/settings";
import { tabHostInbox } from "./inbox/tab-host";

/** Each message's handler, by the message's type. */
const handlers = {
  ...appConnectionsInbox,
  ...browserInbox,
  ...controlInbox,
  ...hostSetupInbox,
  ...mainStateInbox,
  ...schedulesInbox,
  ...settingsInbox,
  ...tabHostInbox,
} satisfies {
  [Type in InboxMessage["type"]]: (
    message: InboxMessageOf<Type>,
    context: WorkspaceRPCContext,
  ) => Promise<void> | void;
};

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
 * Applies `batch` in this process's inbox once every batch numbered before
 * it has applied (`postInboxBatch`), its messages as `applyInbox` does.
 */
export function applyInboxBatch(
  batch: { messages: readonly { type: string }[]; seq: number },
  context: WorkspaceRPCContext,
  byType: InboxHandlers = handlers,
): Promise<void> {
  return postInboxBatch(batch.seq, () =>
    applyBatchMessages(batch.messages, context, byType),
  );
}

/**
 * What main tells the host one way, in the order it said it: a numbered
 * batch over the host's link, applied in `seq` order.
 */
export const inbox = {
  post: base
    .input(type<InboxBatch>())
    .handler(({ context, input }) => applyInboxBatch(input, context)),
};
