import { type RouterClient } from "@orpc/server";

import { router as workspaceRouter } from "../../rpc";
import { hostInternalRouter } from "./internal";

/**
 * Everything main asks of the running workspace: what a window asks
 * (`workspace`) and what only main may (`internal`).
 */
export const hostRouter = {
  internal: hostInternalRouter,
  workspace: workspaceRouter,
};

export type HostClient = RouterClient<typeof hostRouter>;
