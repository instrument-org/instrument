import { type HostedFeatures } from "../../hosted-features";
import { type ModelAccess } from "../../model-access/model-access";

/** A hosted feature the workspace asks about (`isHostedFeatureAvailable`). */
type HostedFeature = Parameters<
  NonNullable<HostedFeatures["isHostedFeatureAvailable"]>
>[0];

/** An Instrument account's state and plan, as a billing status gives them (`accountState.lastRead`). */
type Account = NonNullable<
  ReturnType<NonNullable<ModelAccess["accountState"]>["lastRead"]>
>;

/** A sign-in to Instrument, or a sign-out, the person's or the platform's, and when, in ms. */
interface SignInChange {
  at: number;
  to: "signed-in" | "signed-out";
}

/**
 * Which of the platform's hosted features the account's plan would run now,
 * and the account, as main reads them
 * (`HostedFeatures.isHostedFeatureAvailable`,
 * `isPlatformSearchForEveryModel` and `ModelAccess.accountState`), for the host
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

/** `HostedState` read from the services' own functions, as main or a test has them. */
export function hostedStateOf({
  hosted,
  models,
  signInChange,
}: {
  hosted: Omit<HostedFeatures, "webSearch">;
  models: Pick<ModelAccess, "accountState">;
  signInChange?: () => SignInChange | undefined;
}): HostedState {
  const decisions = hosted.isHostedFeatureAvailable?.("decisions");
  const account = models.accountState?.lastRead();
  const lastChange = signInChange?.();
  return {
    hosted: {
      ...(account && { account }),
      available: decisions === undefined ? {} : { decisions },
      searchForEveryModel: hosted.isPlatformSearchForEveryModel?.() ?? false,
      ...(lastChange && { signInChange: lastChange }),
    },
  };
}
