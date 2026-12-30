import {
  noopImageModelCache,
  noopModelCache,
} from "@instrument-org/ai-gateway";

import { type ModelCaches } from "../../lib/model-access/model-caches";

/** The model lists of a process that keeps none, for a test that reads no list of them. */
export const NOOP_MODEL_CACHES: ModelCaches = {
  imageModelCache: noopImageModelCache,
  modelCache: noopModelCache,
  videoModelCache: { read: () => undefined, write: () => undefined },
};
