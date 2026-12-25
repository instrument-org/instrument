import { type Stopper } from "../../schemas/stop-notice";

/**
 * Whether a chat settling is news to the person: not when their own Stop
 * settled it, which they know of already.
 */
export function settleIsNews({ by }: { by?: Stopper }): boolean {
  return by !== "person";
}
