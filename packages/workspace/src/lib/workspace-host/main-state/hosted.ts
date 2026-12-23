import { type WorkspaceConfig } from "../../../types";

/** A hosted feature the workspace asks about (`isHostedFeatureAvailable`). */
type HostedFeature = Parameters<
  NonNullable<WorkspaceConfig["isHostedFeatureAvailable"]>
>[0];

/**
 * Which of the platform's hosted features the account's plan would run now,
 * and the account's state, as main reads them
 * (`WorkspaceConfig.isHostedFeatureAvailable`,
 * `isPlatformSearchForEveryModel` and `accountState.lastRead`), for the host
 * to read synchronously.
 */
export interface HostedState {
  hosted: {
    /** The account's `state` as the last billing status read for this sign-in gave it (`accountState.lastRead`). */
    accountState?: string;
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
    | "accountState"
    | "isHostedFeatureAvailable"
    | "isPlatformSearchForEveryModel"
  >,
): HostedState {
  const decisions = config.isHostedFeatureAvailable?.("decisions");
  const accountState = config.accountState?.lastRead();
  return {
    hosted: {
      ...(accountState !== undefined && { accountState }),
      available: decisions === undefined ? {} : { decisions },
      searchForEveryModel: config.isPlatformSearchForEveryModel?.() ?? false,
    },
  };
}
