import { type HostedFeatures } from "../../hosted-features";
import { type FromMain } from "./from-main";

/** The platform's hosted features, read from the host's copy of main's state. */
export function hostedFromMain(
  state: FromMain["state"],
): Omit<HostedFeatures, "webSearch"> {
  return {
    isHostedFeatureAvailable: (feature) =>
      state.current().hosted.available[feature],
    isPlatformSearchForEveryModel: () =>
      state.current().hosted.searchForEveryModel,
  };
}
