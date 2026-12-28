import { type PersonChoice, type WorkspaceConfig } from "../../../types";
import { type PreferenceReads } from "../../settings/preference-reads";

/** A Developer flag the workspace asks about (`isFeatureOn`). */
type Feature = Parameters<NonNullable<WorkspaceConfig["isFeatureOn"]>>[0];

/** The config's members `PreferencesState` is read from. */
type PreferencesConfig = Pick<
  WorkspaceConfig,
  | "appSettings"
  | "isFeatureOn"
  | "mayKeepHistory"
  | "mayOfferFeedback"
  | "mayShareActions"
  | "programsWithoutSandbox"
>;

/**
 * The person's settings and the app's Developer flags as the host reads
 * them synchronously: each answer of the config's `isFeatureOn`, `may*` and
 * `programsWithoutSandbox` functions, as main answers it now.
 */
export interface PreferencesState {
  preferences: {
    /** Each flag the workspace asks about, by name, and whether it is on: a flag added to `isFeatureOn` fails here until it is read. */
    features: Record<Feature, boolean>;
    /** Whether main has the app's settings (`appSettings`), which the host then reaches through main. */
    hasAppSettings: boolean;
    mayKeepHistory: PersonChoice;
    mayOfferFeedback: PersonChoice;
    mayShareActions: PersonChoice;
    programsWithoutSandbox: PersonChoice;
  };
}

/**
 * `PreferencesState` read from a config's own functions, as main or a test
 * has it: a choice of the person's the config leaves out was not read.
 */
export function preferencesStateOf(
  config: PreferencesConfig,
): PreferencesState {
  return {
    preferences: {
      features: {
        guides: config.isFeatureOn?.("guides") === true,
        other_computers: config.isFeatureOn?.("other_computers") === true,
      },
      hasAppSettings: config.appSettings !== undefined,
      mayKeepHistory: config.mayKeepHistory?.() ?? "not read",
      mayOfferFeedback: config.mayOfferFeedback?.() ?? "not read",
      mayShareActions: config.mayShareActions?.() ?? "not read",
      programsWithoutSandbox: config.programsWithoutSandbox?.() ?? "not read",
    },
  };
}

/** The settings and flags the host reads synchronously, answered from `state`. */
export function preferencesReads(state: {
  current(): PreferencesState;
}): Required<Omit<PreferenceReads, "appSettings">> {
  const now = () => state.current().preferences;
  return {
    isFeatureOn: (feature) => now().features[feature],
    mayKeepHistory: () => now().mayKeepHistory,
    mayOfferFeedback: () => now().mayOfferFeedback,
    mayShareActions: () => now().mayShareActions,
  };
}

/** Whether native commands may run with no sandbox, answered from `state` (`WorkspaceConfig.programsWithoutSandbox`). */
export function programsWithoutSandboxFrom(state: {
  current(): PreferencesState;
}): () => PersonChoice {
  return () => state.current().preferences.programsWithoutSandbox;
}
