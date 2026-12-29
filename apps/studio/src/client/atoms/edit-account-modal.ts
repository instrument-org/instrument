import { studioModalAtom } from "@/client/atoms/studio-modal";
import { getDefaultStore } from "jotai";

/** The app whose account's name and mark are being edited (`null` when none), read by `<EditAccountModal />` at the window root. */
export const editAccountModalAtom = studioModalAtom<{ slug: string }>();

/** Edits an account from somewhere that goes away, such as a toast. */
export function openEditAccount(slug: string) {
  getDefaultStore().set(editAccountModalAtom, { slug });
}
