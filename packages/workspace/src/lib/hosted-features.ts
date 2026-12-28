import type { WebSearchClient } from "../schemas/web-search";

/** What the platform runs for the workspace, and what it last said of each feature. */
export interface HostedFeatures {
  /**
   * Whether the Instrument account's plan would run one of its hosted
   * features now, as the platform last said: false while the free
   * allowance is spent or the plan leaves it out, so the workspace asks
   * nothing of the platform that it would refuse. Absent, or undefined for
   * a feature not yet heard about, the feature is taken as available.
   */
  isHostedFeatureAvailable?: (feature: "decisions") => boolean | undefined;
  /**
   * Whether a search from a model on the person's own provider goes through
   * the platform's search first: true only while signed in, the platform's
   * switch for it is on, and its plan would run search, as it last said.
   * Absent or false, such a model searches through its provider.
   */
  isPlatformSearchForEveryModel?: () => boolean;
  webSearch: WebSearchClient;
}
