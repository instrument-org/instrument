import { type } from "@orpc/server";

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
 * it, or have it `wait` and apply once the workspace starts. Each message
 * was a direct call into the workspace, and keeps what that call did before
 * the start:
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
 * | `openTabGuest`              | drop         | No tab guest is opened before the start                             |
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
