import { type MainClient } from "./main-contract";
import { notServedYet } from "./not-served-yet";

/**
 * Installs the host's records copier, which relays to main's one copier
 * client call by call (K1-copier), before anything opens a chat or a
 * synced store.
 */
export const installCopierFromMain: (main: MainClient) => void =
  notServedYet("copierFromMain");
