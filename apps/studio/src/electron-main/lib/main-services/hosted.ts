import { type HostedService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  hostedLeases,
  hostedLimiter,
} from "@/electron-main/lib/hosted-limiter";

/**
 * The hosted limiter's leases, as one run's link holds them: the leases the
 * link left go once `closed` aborts.
 */
export function hostedService(closed: AbortSignal): Required<HostedService> {
  return {
    hostedLimiter: hostedLeases(hostedLimiter, { closed }),
  };
}
