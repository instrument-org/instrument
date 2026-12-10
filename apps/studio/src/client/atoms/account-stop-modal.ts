import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type AccountStop } from "@/client/lib/billing";
import { getDefaultStore } from "jotai";

/**
 * Drives the app-wide account stop dialog (`<AccountStopModal />`): what
 * stopped Instrument's models for the account, and its plans.
 */
export const accountStopModalAtom =
  studioModalAtom<Pick<AccountStop, "outcome">>();

export function openAccountStop(stop: Pick<AccountStop, "outcome">) {
  getDefaultStore().set(accountStopModalAtom, stop);
}
