import { type HostedService } from "@instrument-org/workspace/workspace-host-protocol";

import { noteHostedRefusal } from "@/electron-main/lib/hosted-features";
import {
  hostedLeases,
  hostedLimiter,
} from "@/electron-main/lib/hosted-limiter";

/**
 * The hosted limiter's leases, as one run's link holds them: the leases the
 * link left go once `closed` aborts, and the platform's refusals of a
 * search for the account's plan.
 */
export function hostedService(closed: AbortSignal): HostedService {
  return {
    hostedLimiter: hostedLeases(hostedLimiter, { closed }),
    noteHostedRefusal: (refusal) => {
      noteHostedRefusal(refusal);
    },
  };
}
