import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type ChatId } from "../../../schemas/chat-id";
import { type DeviceId } from "../../../schemas/device-id";
import { listChats } from "../../chat/chats";
import { liveHasScheduledChats } from "../../schedule/has-scheduled-chats";
import {
  runScheduledChatNow,
  scheduledRunEvents,
  startScheduler,
} from "../../schedule/run-schedules";
import { type RunUnderWay } from "../../schedule/scheduler";

/** This computer's scheduled chats, which the workspace runs, as main starts and follows them. */
export const schedules = {
  /**
   * Whether the workspace has a scheduled chat, paused ones included, first
   * and at each change (`liveHasScheduledChats`), which main runs in the
   * background and opens at login for.
   */
  liveHasScheduledChats: base.handler(({ signal }) =>
    liveHasScheduledChats(signal),
  ),
  /** Every chat's row (`listChats`), for main's count of the scheduled chats a quit stops. */
  listChats: base.handler(() => listChats()),
  /** The person's Run Now (`runScheduledChatNow`), which says whether a run started. */
  runNow: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => runScheduledChatNow(input.chatId)),
  /**
   * The scheduled runs as main hears of them (`scheduledRunEvents`): the
   * runs under way, whole first and at each change, and each run
   * that ended on the person.
   */
  runs: base.handler(({ signal }) => scheduledRunEvents(signal)),
  /**
   * Starts running this computer's scheduled chats as `deviceId`
   * (`startScheduler`), once in each run of the workspace, taking up the
   * runs of `cutOff`, the runs under way in a run that ended.
   */
  start: base
    .input(type<{ cutOff: RunUnderWay[]; deviceId: DeviceId }>())
    .handler(({ context, input }) => {
      startScheduler({
        cutOff: input.cutOff,
        deviceId: input.deviceId,
        workspaceRef: context.workspaceRef,
      });
    }),
};
