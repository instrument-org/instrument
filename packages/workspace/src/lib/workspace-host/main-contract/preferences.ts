import { type WorkspaceInput } from "../../../machines/workspace";
import { preferencesReads } from "../main-state/preferences";
import { type FromMain } from "./from-main";

/**
 * The person's settings and the Developer flags, as the host reaches them
 * through main: the app's settings through main's service, where main has
 * them, and the flags and `may*` answers from the host's copy of main's
 * state, which the config's `programsWithoutSandbox` is read from as the
 * config is built. A change to that afterwards reaches the host as its own call
 * (`internal.settings.allowProgramsWithoutSandbox`).
 */
export function preferencesFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "appSettings"
  | "isFeatureOn"
  | "mayKeepHistory"
  | "mayOfferFeedback"
  | "mayShareActions"
  | "maySuggestNextMessage"
  | "programsWithoutSandbox"
> {
  const rows = main.client.preferences;
  const { hasAppSettings, programsWithoutSandbox } =
    main.state.current().preferences;
  return {
    ...preferencesReads(main.state),
    ...(hasAppSettings && { appSettings: rows.appSettings }),
    programsWithoutSandbox,
  };
}
