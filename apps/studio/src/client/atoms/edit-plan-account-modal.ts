import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { getDefaultStore } from "jotai";

/** A ChatGPT, Claude or Grok account, by its connection's id. */
interface PlanAccount {
  id: string;
  provider: PlanProvider;
}

/** The subscription account being named (`null` when none), read by `<EditPlanAccountModal />` at the window root. */
export const editPlanAccountModalAtom = studioModalAtom<PlanAccount>();

/** Edits a subscription account from somewhere that goes away, such as a toast. */
export function openEditPlanAccount(account: PlanAccount) {
  getDefaultStore().set(editPlanAccountModalAtom, account);
}
