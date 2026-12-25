import { createSnapshot } from "../../snapshot";
import { type MainState } from "../protocol";
import { browserStateOf } from "./browser";
import { credentialsStateOf } from "./credentials";
import { filesStateOf } from "./files";
import { hostedStateOf } from "./hosted";
import { modelsStateOf } from "./models";
import { preferencesStateOf } from "./preferences";
import { tabHostStateOf } from "./tab-host";
import { timeZoneStateOf } from "./time-zone";

/** The host's copy of main's state, which main sends through the inbox. */
export const mainState = createSnapshot<MainState>("Main's state");

/** The members of a config `MainState` is read from. */
type MainStateConfig = Parameters<typeof browserStateOf>[0] &
  Parameters<typeof credentialsStateOf>[0] &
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
    ...browserStateOf(config),
    ...credentialsStateOf(config),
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
