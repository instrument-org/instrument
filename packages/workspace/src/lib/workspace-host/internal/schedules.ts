import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type DeviceId } from "../../../schemas/device-id";
import { listChats } from "../../chat/chats";
import { startScheduler } from "../../schedule/run-schedules";
import { type RunUnderWay } from "../../schedule/scheduler";

/** This computer's scheduled chats, which the workspace runs, as main starts and follows them. */
export const schedules = {
  /** Every chat's row (`listChats`), for main's count of the scheduled chats a quit stops. */
  listChats: base.handler(({ context }) =>
    listChats(context.services.workspace),
  ),
  /**
   * Starts running this computer's scheduled chats as `deviceId`
   * (`startScheduler`), once in each run of the workspace, taking up the
   * runs of `cutOff`, the runs under way in a run that ended. Answers once
   * they are taken up, so main keeps them for the run after one that ends
   * before then.
   */
  start: base
    .input(type<{ cutOff: RunUnderWay[]; deviceId: DeviceId }>())
    .handler(({ context, input }) =>
      startScheduler({
        cutOff: input.cutOff,
        deviceId: input.deviceId,
        services: context.services,
      }),
    ),
};
