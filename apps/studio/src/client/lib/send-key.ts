import { commandKeyHeld } from "@/client/lib/utils";

/** The send key of a box whose Return starts a new line, shown beside what it presses. */
export const SEND_KEY = "CmdOrCtrl+Enter";

/**
 * Whether a press in a box whose Return starts a new line is its send key,
 * the command key with Return, taking the press when it is.
 */
export function takeSendKey(event: {
  ctrlKey: boolean;
  key: string;
  metaKey: boolean;
  preventDefault: () => void;
}): boolean {
  if (event.key !== "Enter" || !commandKeyHeld(event)) {
    return false;
  }
  event.preventDefault();
  return true;
}
