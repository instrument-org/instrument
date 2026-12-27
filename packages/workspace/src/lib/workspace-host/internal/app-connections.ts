import { type } from "@orpc/server";

import { disconnectApp, disconnectWholeApp } from "../../apps/connection";
import { namedAppAccounts } from "../../apps/elsewhere";
import { base } from "../../../rpc/base";
import { keyBase } from "../../../rpc/key-base";

/** How main records an app's sign-ins and connections. */
export const appConnections = {
  /** Disconnects an app, or one further way of it, on this computer (`disconnectApp`). */
  disconnectApp: keyBase
    .input(type<{ slug: string }>())
    .handler(({ input }) => disconnectApp(input.slug)),
  /** Disconnects an app with every further way of it (`disconnectWholeApp`). */
  disconnectWholeApp: keyBase
    .input(
      type<{
        event?: "disconnected" | "removed";
        slug: string;
      }>(),
    )
    .handler(({ input: { event, slug } }) =>
      disconnectWholeApp(slug, event && { event }),
    ),
  /** Every account the workspace's apps are named with, on this computer and the others. */
  namedAppAccounts: base.handler(() => namedAppAccounts()),
};
