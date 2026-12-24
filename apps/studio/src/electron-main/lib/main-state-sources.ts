import {
  type MainState,
  type MainStateSource,
} from "@instrument-org/workspace/workspace-host-protocol";

import { browserState } from "./main-state/browser";
import { credentialsState } from "./main-state/credentials";
import { filesState } from "./main-state/files";
import { hostedState } from "./main-state/hosted";
import { modelsState } from "./main-state/models";
import { preferencesState } from "./main-state/preferences";
import { tabHostState } from "./main-state/tab-host";
import { timeZoneState } from "./main-state/time-zone";

/** Where main reads each service's part of the state the host reads synchronously. */
const sources: MainStateSource<Partial<MainState>>[] = [
  browserState,
  credentialsState,
  filesState,
  hostedState,
  modelsState,
  preferencesState,
  tabHostState,
  timeZoneState,
];

/** All of main's state the host reads synchronously: the first batch of each run. */
export function fullMainState(): MainState {
  return {
    ...browserState.full(),
    ...credentialsState.full(),
    ...filesState.full(),
    ...hostedState.full(),
    ...modelsState.full(),
    ...preferencesState.full(),
    ...tabHostState.full(),
    ...timeZoneState.full(),
  };
}

/**
 * Hands `push` the fields of main's state that changed, each time one of
 * its sources changes, until the answered unsubscribe.
 */
export function pushMainStateChanges(
  push: (changed: Partial<MainState>) => void,
): () => void {
  const stops = sources.map((source) => source.changes(push));
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
}
