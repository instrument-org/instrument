import { publisher } from "../../../../rpc/publisher";
import { applyMainStateChange, mainState } from "../../main-state";
import { type InboxHandlers } from "./handlers";
import { type MainState } from "../../protocol";

/** Main's state the host reads synchronously: sent whole, then the fields that changed. */
export const mainStateInbox = {
  mainState: (message: { state: MainState }) => {
    mainState.set(message.state);
    publisher.publish("models.changed", null);
    publisher.publish("defaultModel.changed", null);
  },
  mainStateChanged: (message: { changed: Partial<MainState> }) => {
    applyMainStateChange(mainState, message.changed);
  },
} satisfies InboxHandlers;
