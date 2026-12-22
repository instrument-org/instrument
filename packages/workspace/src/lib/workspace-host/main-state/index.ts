import { createSnapshot } from "../../snapshot";
import { type BrowserState } from "./browser";
import { type ModelsState } from "./models";
import { type PreferencesState } from "./preferences";
import { type TabHostState } from "./tab-host";

/**
 * What main keeps that the workspace reads synchronously, pushed to the host
 * as it changes, one file per service.
 */
export type MainState = BrowserState &
  ModelsState &
  PreferencesState &
  TabHostState;

/** The host's copy of main's state, which main sends through the inbox. */
export const mainState = createSnapshot<MainState>("Main's state");
