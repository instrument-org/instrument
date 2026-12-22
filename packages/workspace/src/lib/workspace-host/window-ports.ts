import { type SupportedMessagePort } from "@orpc/client/message-port";

import { notServedYet } from "./not-served-yet";

/**
 * Serves the workspace's router to one window over the port main granted
 * for it, named by its `webContents` id (C1-window-ports).
 */
export const serveWindowPort: (
  port: SupportedMessagePort,
  webContentsId: number,
) => void = notServedYet("windowPorts");
