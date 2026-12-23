import { publisher } from "../../../../rpc/publisher";
import { mainState } from "../../main-state";
import { type InboxHandlers } from "./handlers";
import { type MainState } from "../../protocol";

/** The parts of main's state a model list reads (`models.changed`). */
const READ_BY_MODEL_LISTS = [
  "modelRoutes",
  "providerConfigs",
  "unavailableProviders",
] as const satisfies (keyof MainState)[];

/** The parts of main's state the default model is worked out from (`defaultModel.changed`). */
const READ_FOR_THE_DEFAULT = [
  "disabledProviders",
  "hosted",
  "preferences",
  "providerConfigs",
] as const satisfies (keyof MainState)[];

/** Main's state the host reads synchronously: sent whole, then the fields that changed. */
export const mainStateInbox = {
  mainState: (message: { state: MainState }) => {
    mainState.set(message.state);
    publisher.publish("models.changed", null);
    publisher.publish("defaultModel.changed", null);
  },
  mainStateChanged: (message: { changed: Partial<MainState> }) => {
    mainState.update(message.changed);
    if (
      READ_BY_MODEL_LISTS.some((key) => Object.hasOwn(message.changed, key))
    ) {
      publisher.publish("models.changed", null);
    }
    if (
      READ_FOR_THE_DEFAULT.some((key) => Object.hasOwn(message.changed, key))
    ) {
      publisher.publish("defaultModel.changed", null);
    }
  },
} satisfies InboxHandlers;
