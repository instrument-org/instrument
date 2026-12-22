import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type DeviceId } from "../../../schemas/device-id";
import { computerName } from "../../chat/asks";
import { liveChatList } from "../../chat/live-chat-list";

/** What the menu bar's chat list reads. */
export const tray = {
  /** The name a computer goes by (`computerName`). */
  computerName: base
    .input(type<{ device: DeviceId }>())
    .handler(({ input }) => computerName(input.device)),
  /** The chats, whole after every change (`liveChatList`). */
  liveChatList: base.handler(({ signal }) => liveChatList(signal)),
};
