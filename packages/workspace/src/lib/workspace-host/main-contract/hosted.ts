import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The hosted limiter and the platform's hosted features: the rows main serves the host, by their place in the config (S5-hosted). */
export const hostedRows = rowTable<WorkspaceConfig>()({});

/** The hosted limiter and the platform's hosted features, as the host reaches them through main (S5-hosted). */
export function hostedFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  "hostedLimiter" | "isHostedFeatureAvailable" | "isPlatformSearchForEveryModel"
> {
  return {
    hostedLimiter: notServedYetGroup("hostedLimiter"),
    isHostedFeatureAvailable: notServedYet("isHostedFeatureAvailable"),
    isPlatformSearchForEveryModel: notServedYet(
      "isPlatformSearchForEveryModel",
    ),
  };
}
