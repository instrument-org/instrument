import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { getDefaultStore } from "jotai";

interface ManageProviderModalState {
  config: ClientAIProviderConfig;
  /** Opens with the field for a new key ready, for a key that stopped working. */
  replacesKey?: boolean;
}

/**
 * The saved key or server being managed (`null` when none).
 * `<ManageProviderModal />` at the window root reads it; `manageProvider`
 * sets it.
 */
export const manageProviderModalAtom =
  studioModalAtom<ManageProviderModalState>();

export function manageProvider(
  config: ClientAIProviderConfig,
  { replacesKey }: Pick<ManageProviderModalState, "replacesKey"> = {},
) {
  getDefaultStore().set(manageProviderModalAtom, { config, replacesKey });
}
