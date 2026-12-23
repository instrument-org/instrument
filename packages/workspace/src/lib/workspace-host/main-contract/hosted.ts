import { type WorkspaceInput } from "../../../machines/workspace";
import { type FromMain } from "./from-main";

/**
 * The hosted limiter and the platform's hosted features, as the host
 * reaches them through main: a lease acquired through main's service and
 * released through the notice lane, a refusal for the account's plan told
 * through it too, and the features read from the host's copy of main's
 * state.
 */
export function hostedFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "hostedLimiter"
  | "isHostedFeatureAvailable"
  | "isPlatformSearchForEveryModel"
  | "noteHostedRefusal"
> {
  const rows = main.client.hosted;
  return {
    hostedLimiter: rows.hostedLimiter,
    isHostedFeatureAvailable: (feature) =>
      main.state.current().hosted.available[feature],
    isPlatformSearchForEveryModel: () =>
      main.state.current().hosted.searchForEveryModel,
    noteHostedRefusal: (refusal) => {
      void rows.noteHostedRefusal(refusal);
    },
  };
}
