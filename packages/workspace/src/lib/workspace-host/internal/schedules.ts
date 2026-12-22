import { EventPublisher, type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type ChatId } from "../../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../../schemas/session/message-data-part";
import { chatIsWorking, listChats } from "../../chat/chats";
import { enqueueWake } from "../../chat/wake-queue";
import { chatSchedule } from "../../chat-settings";
import { lastScheduledRunDue } from "../../schedule/last-run";
import { scheduledRunVerdict } from "../../schedule/run-verdict";

/** What main's scheduler of this computer's scheduled chats reads and starts. */
export const schedules = {
  /** Whether the chat is at work (`chatIsWorking`). */
  chatIsWorking: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatIsWorking(input.chatId)),
  /** The chat's schedule setting (`chatSchedule`). */
  chatSchedule: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatSchedule(input.chatId)),
  /**
   * The chats on their way to the Trash, as they are, then again after each
   * change, for main to keep as it was read from the actor.
   */
  chatsBeingTrashed: base.handler(async function* ({ context, signal }) {
    const lists = new EventPublisher<{ list: ChatId[] }>();
    const heard = lists.subscribe("list", { signal });
    let last = context.workspaceRef.getSnapshot().context.chatsBeingTrashed;
    const watching = context.workspaceRef.subscribe((snapshot) => {
      const now = snapshot.context.chatsBeingTrashed;
      if (now !== last) {
        last = now;
        lists.publish("list", [...now]);
      }
    });
    try {
      yield [...last];
      yield* heard;
    } finally {
      watching.unsubscribe();
    }
  }),
  /** The latest run time the chat's records say a run was for (`lastScheduledRunDue`). */
  lastScheduledRunDue: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => lastScheduledRunDue(input.chatId)),
  /** Every chat's row (`listChats`). */
  listChats: base.handler(() => listChats()),
  /** How the chat's last run ended (`scheduledRunVerdict`). */
  scheduledRunVerdict: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => scheduledRunVerdict(input.chatId)),
  /** Starts a run's turn through the wake queue with its `scheduledRun` part. */
  startRun: base
    .input(
      type<{
        chatId: ChatId;
        data: SessionMessageDataPart.DataParts["scheduledRun"];
      }>(),
    )
    .handler(({ context, input: { chatId, data } }) =>
      enqueueWake({
        chatId,
        part: { data, type: "data-scheduledRun" },
        workspaceRef: context.workspaceRef,
      }),
    ),
  /** Stops every session of the chat as the app, which wakes nothing. */
  stopChat: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ context, input }) => {
      context.workspaceRef.send({
        type: "stopSessions",
        value: { id: input.chatId, notice: { by: "app", wakesChat: false } },
      });
    }),
};
