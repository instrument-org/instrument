import { type SupportedMessagePort } from "@orpc/client/message-port";

import { notServedYet } from "./not-served-yet";

/**
 * Takes a port main granted to one of the agent's shell processes, which
 * main forked (K2-shell): the host's shell client speaks to it there.
 */
export const acceptShellPort: (port: SupportedMessagePort) => void =
  notServedYet("shellFromMain");
