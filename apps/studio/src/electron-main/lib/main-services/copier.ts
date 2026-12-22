import {
  type CopierService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of main's records copier, relayed to the host (K1-copier). */
export function copierService(): CopierService {
  return {
    lookedOnce: notServedYet("copier.lookedOnce"),
  };
}
