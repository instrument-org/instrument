import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type DeviceId } from "../../../schemas/device-id";
import { computerName } from "../../chat/asks";
import { listComputers } from "../../computers";
import { liveTrayChats } from "../../chat/live-tray-chats";

/** What the menu bar's chat list reads. */
export const tray = {
  /** The name a computer goes by (`computerName`). */
  computerName: base
    .input(type<{ device: DeviceId }>())
    .handler(({ input }) => computerName(input.device)),
  /** Whether more than one computer uses the workspace, so a schedule says which one runs it. */
  hasOtherComputers: base.handler(
    async () => (await listComputers()).length > 1,
  ),
  /**
   * The chats the menu can show, as it reads them, whole again each time
   * that changes (`liveTrayChats`).
   */
  view: base.handler(({ context, signal }) =>
    liveTrayChats(context.services.workspace, signal),
  ),
};
