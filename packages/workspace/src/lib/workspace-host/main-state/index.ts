import { publisher } from "../../../rpc/publisher";
import { createSnapshot, type Snapshot } from "../../snapshot";
import { type MainState } from "../protocol";
import { appListsStateOf } from "./app-lists";
import { browserStateOf } from "./browser";
import { filesStateOf } from "./files";
import { hostedStateOf } from "./hosted";
import { modelsStateOf } from "./models";
import { preferencesStateOf } from "./preferences";
import { tabHostStateOf } from "./tab-host";
import { timeZoneStateOf } from "./time-zone";

/** The host's copy of main's state, which main sends through the inbox. */
export const mainState = createSnapshot<MainState>("Main's state");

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
 * what reads them: a model list (`models.changed`), the default model
 * (`defaultModel.changed`) and a list of apps (`app.updated`).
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
  if (Object.hasOwn(changed, "appLists")) {
    publisher.publish("app.updated", null);
  }
}

/** The members of a config `MainState` is read from. */
type MainStateConfig = Parameters<typeof appListsStateOf>[0] &
  Parameters<typeof browserStateOf>[0] &
  Parameters<typeof filesStateOf>[0] &
  Parameters<typeof hostedStateOf>[0] &
  Parameters<typeof modelsStateOf>[0] &
  Parameters<typeof preferencesStateOf>[0] &
  Parameters<typeof tabHostStateOf>[0];

/**
 * `MainState` read from a config's own functions, or from the input main
 * builds its config from: what main would send for it.
 */
export function mainStateOf(config: MainStateConfig): MainState {
  return {
    ...appListsStateOf(config),
    ...browserStateOf(config),
    ...filesStateOf(config),
    ...hostedStateOf(config),
    ...modelsStateOf(config),
    ...preferencesStateOf(config),
    ...tabHostStateOf(config),
    ...timeZoneStateOf(),
  };
}

/**
 * Where main reads one service's part of `MainState`: all of it, for the
 * first batch of each run, and each change as it happens, pushed with the
 * fields that changed until the answered unsubscribe.
 */
export interface MainStateSource<T> {
  changes(push: (changed: Partial<T>) => void): () => void;
  full(): T;
}
