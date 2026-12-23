import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain } from "../crossing";
import { hostedRows } from "../protocol";

/**
 * The hosted limiter and the platform's hosted features, as the host
 * reaches them through main: a lease acquired over the link and released
 * through the notice lane, a refusal for the account's plan told through
 * it too, and the features read from the host's copy of main's state.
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
  const rows = rowsFromMain<WorkspaceConfig, typeof hostedRows>(
    hostedRows,
    main.config,
    main.say,
  );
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
