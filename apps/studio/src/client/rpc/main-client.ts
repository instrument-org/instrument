import { type WindowRouter } from "@/electron-main/rpc/routes";
import { createORPCClient } from "@orpc/client";
import { type RouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";

import { mainLink } from "./main-link";
import { MAIN_QUERY_DEFAULTS } from "./query-defaults";

const baseClient: RouterClient<Omit<WindowRouter, "workspace">> =
  createORPCClient(mainLink);

/**
 * The window's client for main alone: every route but the workspace's, which
 * its host answers (`rpcClient`). What answers main while main waits on the
 * window (`answer-tab-asks.ts`) and everything it loads ask through this one,
 * so an answer never waits on the host; its queries are the same cached ones
 * as `rpcClient`'s.
 */
export const mainClient = createTanstackQueryUtils(baseClient, {
  experimental_defaults: MAIN_QUERY_DEFAULTS,
});
