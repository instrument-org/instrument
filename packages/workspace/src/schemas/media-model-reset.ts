import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { z } from "zod";

/** An image or video model as the person knows it: its name and its connection's. */
const MediaModelNamesSchema = z.object({
  connection: z.string(),
  model: z.string(),
});

/**
 * The image or video model was cleared because its connection was removed.
 * `removed` is the one that was set; `fallback` is the one the next use sets
 * as the app's pick, or null where nothing connected makes any.
 */
export const MediaModelResetSchema = z.object({
  fallback: MediaModelNamesSchema.extend({
    uri: AIGatewayModelURI.Schema,
  }).nullable(),
  removed: MediaModelNamesSchema,
});

export type MediaModelReset = z.output<typeof MediaModelResetSchema>;
