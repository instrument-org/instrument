import { loginModalAtom, openLogin } from "@/client/atoms/login-modal";
import { atom, getDefaultStore } from "jotai";

/**
 * The state of the modal the wait on the browser started from, which keeps
 * its place unseen under the wait's dialog and is back once that closes.
 */
export const behindWebsiteWaitAtom = atom<unknown>(null);

/**
 * Opens the Add a provider dialog in place of one that asked for Instrument,
 * whose `onCompleted` any other provider answers too.
 */
export function openAddProvider() {
  const opening = getDefaultStore().get(loginModalAtom);
  openLogin(
    { forStoppedChat: opening?.props?.forStoppedChat },
    opening?.onCompleted,
  );
}
