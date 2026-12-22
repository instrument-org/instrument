import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { preferencesReads } from "../main-state/preferences";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "./rows";

/** The person's settings and the Developer flags: the rows main serves the host, by their place in the config. */
export const preferencesRows = rowTable<WorkspaceConfig>()({
  appSettings: { list: "call", set: "call" },
});

/**
 * The person's settings and the Developer flags, as the host reaches them
 * through main: the app's settings over the link, where main has them, and
 * the flags and `may*` answers from the host's copy of main's state, which
 * the config's `programsWithoutSandbox` is read from as the config is
 * built. A change to that afterwards reaches the host as its own call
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
  | "mayScheduleChats"
  | "mayShareActions"
  | "maySuggestNextMessage"
  | "programsWithoutSandbox"
> {
  const rows = rowsFromMain<WorkspaceConfig, typeof preferencesRows>(
    preferencesRows,
    main.config,
    main.say,
  );
  const { hasAppSettings, programsWithoutSandbox } =
    main.state.current().preferences;
  return {
    ...preferencesReads(main.state),
    ...(hasAppSettings && { appSettings: rows.appSettings }),
    programsWithoutSandbox,
  };
}
