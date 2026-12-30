import { namedAppAccounts } from "../../apps/elsewhere";
import { base } from "../../../rpc/base";

/** How main records an app's sign-ins and connections. */
export const appConnections = {
  /** Every account the workspace's apps are named with, on this computer and the others. */
  namedAppAccounts: base.handler(({ context }) =>
    namedAppAccounts(context.services.apps),
  ),
};
