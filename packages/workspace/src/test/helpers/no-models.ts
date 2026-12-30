// The subpath, since the package root costs every test file that loads this a
// second of module evaluation.
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";

import { type ModelAccess } from "../../lib/model-access/model-access";

/** The models of a person who has connected none and is not signed in. */
export const NO_MODELS: ModelAccess = {
  getAIProviderConfigs: () => [],
  modelCache: noopModelCache,
};
