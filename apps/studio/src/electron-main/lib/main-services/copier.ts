import {
  type CopierService,
  copierServiceOf,
} from "@instrument-org/workspace/electron";

import { mainDevicesFolder } from "../main-place";

/** Main's side of main's records copier, relayed to the host. */
export function copierService(): CopierService {
  return copierServiceOf(() => mainDevicesFolder().copy);
}
