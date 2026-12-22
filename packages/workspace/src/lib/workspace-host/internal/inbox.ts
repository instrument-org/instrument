import { type } from "@orpc/server";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { base } from "../../../rpc/base";
import { appConnectionsInbox } from "./inbox/app-connections";
import { browserInbox } from "./inbox/browser";
import { controlInbox } from "./inbox/control";
import { type InboxHandlers } from "./inbox/handlers";
import { mainStateInbox } from "./inbox/main-state";
import { settingsInbox } from "./inbox/settings";
import { tabHostInbox } from "./inbox/tab-host";

const handlers = {
  ...appConnectionsInbox,
  ...browserInbox,
  ...controlInbox,
  ...mainStateInbox,
  ...settingsInbox,
  ...tabHostInbox,
};

type Handlers = typeof handlers;

/** One message main tells the host, named by `type`, as its handler takes it. */
export type InboxMessage = {
  [K in keyof Handlers]: { type: K } & Parameters<Handlers[K]>[0];
}[keyof Handlers];

/**
 * Applies `messages` to the running workspace one at a time, in the order
 * main sent them, each after the one before it has finished. Each message
 * stands alone: one that fails, or that the host has no handler for, is
 * captured with its type, and the rest still apply.
 */
export async function applyInbox(
  messages: readonly { type: string }[],
  context: WorkspaceRPCContext,
  byType: InboxHandlers = handlers,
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
      context.workspaceConfig.captureException(error, {
        area: "inbox",
        data: { type: message.type },
      });
    }
  }
}

/** What main tells the host one way, in the order it said it. */
export const inbox = {
  post: base
    .input(type<InboxMessage[]>())
    .handler(({ context, input }) => applyInbox(input, context)),
};
