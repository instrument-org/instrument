import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type ChatId } from "../../../schemas/chat-id";
import { type DeviceId } from "../../../schemas/device-id";
import { listChats } from "../../chat/chats";
import {
  hasScheduledRunOwed,
  startScheduler,
} from "../../schedule/run-schedules";
import { scheduledRunEnd } from "../../schedule/run-verdict";
import { type RunUnderWay } from "../../schedule/scheduler";

/** What a scheduled run has for the person. */
interface RunNews {
  /** Absent for a run that stopped short or still works. */
  hasNews?: boolean;
  question?: string;
  /**
   * The run stopped short, and the scheduler nudges it on or tells of it as
   * it ends (`scheduledRunEnded`). Absent for one whose turn could not start,
   * which nothing nudges on.
   */
  stoppedShort?: true;
}

/** This computer's scheduled chats, which the workspace runs, as main starts and follows them. */
export const schedules = {
  /** Whether a scheduled run is under way or owed (`Scheduler.hasRunOwed`), which an automatic restart waits for. */
  hasRunOwed: base.handler(() => hasScheduledRunOwed()),
  /** Every chat's row (`listChats`), for main's count of the scheduled chats a quit stops. */
  listChats: base.handler(({ context }) =>
    listChats(context.services.workspace),
  ),
  /**
   * What the person is told of the chat's scheduled run that just settled,
   * once its check has answered (`scheduledRunEnd`): whether it has news,
   * which a run that waits on them and one whose check can't be read have,
   * what its reply asks them, and whether it stopped short, which is told of
   * once it ends. One still working is told of as it stands, as any chat is
   * that settles with a job left running: the scheduler lets it go.
   */
  runNews: base
    .input(type<{ chatId: ChatId }>())
    .handler(async ({ context, input: { chatId } }): Promise<RunNews> => {
      const end = await scheduledRunEnd(context.services.models, chatId).catch(
        () => undefined,
      );
      const hasNews =
        end === undefined || end.verdict === "waiting" ? true : end.hasNews;
      return {
        ...(hasNews === undefined ? {} : { hasNews }),
        ...(end?.question === undefined ? {} : { question: end.question }),
        ...(end?.verdict === "stalled" &&
          !end.notStarted && { stoppedShort: true }),
      };
    }),
  /**
   * Starts running this computer's scheduled chats as `deviceId`
   * (`startScheduler`), once in each run of the workspace, taking up the
   * runs of `cutOff`, the runs under way in a run that ended, and telling
   * the person of those of `closedOn`, under way as the app last closed.
   * Answers once they are taken up, so main keeps them for the run after one
   * that ends before then.
   */
  start: base
    .input(
      type<{
        closedOn: RunUnderWay[];
        cutOff: RunUnderWay[];
        deviceId: DeviceId;
      }>(),
    )
    .handler(({ context, input }) =>
      startScheduler({
        closedOn: input.closedOn,
        cutOff: input.cutOff,
        deviceId: input.deviceId,
        services: context.services,
      }),
    ),
};
