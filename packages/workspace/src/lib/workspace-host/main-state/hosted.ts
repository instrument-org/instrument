import { type WorkspaceConfig } from "../../../types";

/** A hosted feature the workspace asks about (`isHostedFeatureAvailable`). */
type HostedFeature = Parameters<
  NonNullable<WorkspaceConfig["isHostedFeatureAvailable"]>
>[0];

/**
 * Which of the platform's hosted features the account's plan would run now,
 * as main reads them (`WorkspaceConfig.isHostedFeatureAvailable` and
 * `isPlatformSearchForEveryModel`), for the host to read synchronously.
 */
export interface HostedState {
  hosted: {
    /** Whether each feature would run now; absent for one not yet heard about. */
    available: Partial<Record<HostedFeature, boolean>>;
    /** Whether a search from a model on the person's own provider goes through the platform's search first. */
    searchForEveryModel: boolean;
  };
}

/** `HostedState` read from a config's own functions, as main or a test has it. */
export function hostedStateOf(
  config: Pick<
    WorkspaceConfig,
    "isHostedFeatureAvailable" | "isPlatformSearchForEveryModel"
  >,
): HostedState {
  const decisions = config.isHostedFeatureAvailable?.("decisions");
  return {
    hosted: {
      available: decisions === undefined ? {} : { decisions },
      searchForEveryModel: config.isPlatformSearchForEveryModel?.() ?? false,
    },
  };
}
