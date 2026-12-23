import { publisher } from "../../../../rpc/publisher";
import { type Snapshot } from "../../../snapshot";
import { mainState } from "../../main-state";
import { type InboxHandlers } from "./handlers";
import { type MainState } from "../../protocol";

/** The parts of main's state a model list reads (`models.changed`). */
const READ_BY_MODEL_LISTS = [
  "providerConfigs",
  "unavailableProviders",
] as const satisfies (keyof MainState)[];

/** The parts of main's state the default model is worked out from (`defaultModel.changed`). */
const READ_FOR_THE_DEFAULT = [
  "hosted",
  "preferences",
  "providerConfigs",
] as const satisfies (keyof MainState)[];

/**
 * Writes the fields of main's state that changed over `copy`, saying so to
 * what reads them: a model list (`models.changed`) and the default model
 * (`defaultModel.changed`).
 */
export function applyMainStateChange(
  copy: Snapshot<MainState>,
  changed: Partial<MainState>,
): void {
  copy.update(changed);
  if (READ_BY_MODEL_LISTS.some((key) => Object.hasOwn(changed, key))) {
    publisher.publish("models.changed", null);
  }
  if (READ_FOR_THE_DEFAULT.some((key) => Object.hasOwn(changed, key))) {
    publisher.publish("defaultModel.changed", null);
  }
}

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
