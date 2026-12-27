import { type WorkspaceConfig } from "../../../types";

/** A hosted feature the workspace asks about (`isHostedFeatureAvailable`). */
type HostedFeature = Parameters<
  NonNullable<WorkspaceConfig["isHostedFeatureAvailable"]>
>[0];

/** An Instrument account's state and plan, as a billing status gives them (`accountState.lastRead`). */
type Account = NonNullable<
  ReturnType<NonNullable<WorkspaceConfig["accountState"]>["lastRead"]>
>;

/** A sign-in to Instrument, or a sign-out, the person's or the platform's, and when, in ms. */
interface SignInChange {
  at: number;
  to: "signed-in" | "signed-out";
}

/**
 * Which of the platform's hosted features the account's plan would run now,
 * and the account, as main reads them
 * (`WorkspaceConfig.isHostedFeatureAvailable`,
 * `isPlatformSearchForEveryModel` and `accountState.lastRead`), for the host
 * to read synchronously.
 */
export interface HostedState {
  hosted: {
    /** The account as the last billing status read for this sign-in gave it (`accountState.lastRead`). */
    account?: Account;
    /** Whether each feature would run now; absent for one not yet heard about. */
    available: Partial<Record<HostedFeature, boolean>>;
    /** Whether a search from a model on the person's own provider goes through the platform's search first. */
    searchForEveryModel: boolean;
    /** The last sign-in or sign-out, in an earlier launch or this one, which moves the default model (`startMovingDefaultModel`). */
    signInChange?: SignInChange;
  };
}

/** `HostedState` read from a config's own functions, as main or a test has it. */
export function hostedStateOf(
  config: Pick<
    WorkspaceConfig,
    | "accountState"
    | "isHostedFeatureAvailable"
    | "isPlatformSearchForEveryModel"
  > & { signInChange?: () => SignInChange | undefined },
): HostedState {
  const decisions = config.isHostedFeatureAvailable?.("decisions");
  const account = config.accountState?.lastRead();
  const signInChange = config.signInChange?.();
  return {
    hosted: {
      ...(account && { account }),
      available: decisions === undefined ? {} : { decisions },
      searchForEveryModel: config.isPlatformSearchForEveryModel?.() ?? false,
      ...(signInChange && { signInChange }),
    },
  };
}
