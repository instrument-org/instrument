import { type } from "@orpc/server";

import { type ChatId } from "../../../schemas/chat-id";
import { actionLog, recordAction } from "../../actions/log";
import { readActions, readActionsNewestFirst } from "../../actions/read";
import { type ActionInput, type LoggedAction } from "../../actions/schema";
import {
  activityCsv,
  clearOwnActivity,
  countOwnActivity,
  removeOwnActivity,
} from "../../activity/store";
import { type ActivityFilter } from "../../activity/schema";
import { chatSessions } from "../../chat-info";
import { listMemories, memoryDir } from "../../memory/store";
import { chatDir, chatIds, deletedChats } from "../../record-folders";
import { base } from "../../../rpc/base";

/** The kind a line of the action log is about: a capped line, the kind it left out. */
function kindOf(action: LoggedAction): string {
  return action.kind === "capped" ? action.of : action.kind;
}

/**
 * The action log and the activity log main reads, records and clears, and
 * what a problem report reads of the workspace.
 */
export const activity = {
  activityCsv: base
    .input(type<{ filter: ActivityFilter }>())
    .handler(({ input }) => activityCsv(input.filter)),
  chatDir: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatDir(input.chatId)),
  chatIds: base.handler(() => chatIds()),
  chatSessions: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatSessions(input.chatId)),
  /**
   * Deletes from the action log what was recorded at or after `since`, or
   * everything without it, of each kind `kinds` names true, and of any kind
   * it does not name when `otherKinds` is (`ActionLog.clear`).
   */
  clearActions: base
    .input(
      type<{
        kinds: Record<string, boolean>;
        otherKinds: boolean;
        since?: number;
      }>(),
    )
    .handler(({ input }) => {
      const { kinds, otherKinds } = input;
      actionLog().clear(input.since, (action) => {
        const kind = kindOf(action);
        return Object.hasOwn(kinds, kind) ? kinds[kind] === true : otherKinds;
      });
    }),
  /** The chats marked deleted, whose ids a report leaves out too. */
  deletedChats: base.handler(() => deletedChats()),
  clearOwnActivity: base
    .input(type<{ since?: number }>())
    .handler(({ input }) => clearOwnActivity(input.since)),
  countOwnActivity: base
    .input(type<{ since?: number }>())
    .handler(({ input }) => countOwnActivity(input.since)),
  memories: base.handler(() => listMemories(memoryDir())),
  readActions: base
    .input(type<{ limit?: number; since: number; until?: number }>())
    .handler(({ context, input }) =>
      readActions({ ...input, personData: context.services.personData }),
    ),
  readActionsNewestFirst: base
    .input(
      type<{ limit: number; since: number; skip: number; until: number }>(),
    )
    .handler(({ context, input }) =>
      readActionsNewestFirst({
        ...input,
        personData: context.services.personData,
      }),
    ),
  /** Records what the person did; answers whether a workspace was running to take it (`recordAction`). */
  recordAction: base
    .input(type<{ action: ActionInput }>())
    .handler(({ input }) => recordAction(input.action)),
  removeActions: base
    .input(type<{ actions: LoggedAction[] }>())
    .handler(({ input }) => {
      actionLog().remove(input.actions);
    }),
  removeOwnActivity: base
    .input(type<{ ids: string[] }>())
    .handler(({ input }) => removeOwnActivity(input.ids)),
};
