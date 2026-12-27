import { publisher } from "../../../../rpc/publisher";
import { applyMainStateChange, mainState } from "../../main-state";
import { followTimeZone } from "../../main-state/time-zone";
import { type InboxHandlers } from "./handlers";
import { type MainState } from "../../protocol";

/** Main's state the host reads synchronously: sent whole, then the fields that changed. */
export const mainStateInbox = {
  mainState: (message: { state: MainState }) => {
    mainState.set(message.state);
    followTimeZone(message.state.timeZone);
    publisher.publish("models.changed", null);
    publisher.publish("defaultModel.changed", null);
  },
  mainStateChanged: (message: { changed: Partial<MainState> }) => {
    applyMainStateChange(mainState, message.changed);
    if (message.changed.timeZone !== undefined) {
      followTimeZone(message.changed.timeZone);
    }
  },
} satisfies InboxHandlers;
