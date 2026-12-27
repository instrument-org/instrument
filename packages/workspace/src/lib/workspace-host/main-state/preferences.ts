import { type WorkspaceConfig } from "../../../types";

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
  | "maySuggestNextMessage"
  | "programsWithoutSandbox"
  | "storedDefaultModel"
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
    mayKeepHistory: boolean;
    mayOfferFeedback: boolean;
    mayShareActions: boolean;
    maySuggestNextMessage: boolean;
    programsWithoutSandbox: boolean;
    /** The default model Settings stores, and what it stands in for (`storedDefaultModel`). */
    storedDefaultModel: ReturnType<
      NonNullable<WorkspaceConfig["storedDefaultModel"]>["read"]
    >;
  };
}

/**
 * `PreferencesState` read from a config's own functions, as main or a test
 * has it: a function the config leaves out answers as the workspace reads
 * one that is absent.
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
      mayKeepHistory: config.mayKeepHistory?.() ?? true,
      mayOfferFeedback: config.mayOfferFeedback?.() ?? true,
      mayShareActions: config.mayShareActions?.() ?? true,
      maySuggestNextMessage: config.maySuggestNextMessage?.() ?? true,
      programsWithoutSandbox: config.programsWithoutSandbox?.() ?? false,
      storedDefaultModel: config.storedDefaultModel?.read() ?? {},
    },
  };
}

/** The settings and flags the host reads synchronously, answered from `state`. */
export function preferencesReads(state: {
  current(): PreferencesState;
}): Required<
  Pick<
    WorkspaceConfig,
    | "isFeatureOn"
    | "mayKeepHistory"
    | "mayOfferFeedback"
    | "mayShareActions"
    | "maySuggestNextMessage"
    | "programsWithoutSandbox"
  >
> {
  const now = () => state.current().preferences;
  return {
    isFeatureOn: (feature) => now().features[feature],
    mayKeepHistory: () => now().mayKeepHistory,
    mayOfferFeedback: () => now().mayOfferFeedback,
    mayShareActions: () => now().mayShareActions,
    maySuggestNextMessage: () => now().maySuggestNextMessage,
    programsWithoutSandbox: () => now().programsWithoutSandbox,
  };
}
