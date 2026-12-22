import { mainState } from "../../main-state";
import { type InboxHandlers } from "./handlers";
import { type MainState } from "../../protocol";

/** Main's state the host reads synchronously: sent whole, then the fields that changed. */
export const mainStateInbox = {
  mainState: (message: { state: MainState }) => {
    mainState.set(message.state);
  },
  mainStateChanged: (message: { changed: Partial<MainState> }) => {
    mainState.update(message.changed);
  },
} satisfies InboxHandlers;
