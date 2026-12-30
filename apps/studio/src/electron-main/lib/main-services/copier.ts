import { copierServiceOf } from "@instrument-org/workspace/local-records";
import { type CopierService } from "@instrument-org/workspace/workspace-host-protocol";

import { mainDevicesFolder } from "../main-place";

/** Main's side of main's records copier, relayed to the host. */
export function copierService(): CopierService {
  return copierServiceOf(() => mainDevicesFolder().copy);
}
