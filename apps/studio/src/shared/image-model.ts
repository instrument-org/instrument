import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { z } from "zod";

/** An image model as the person knows it: its name and its connection's. */
const ImageModelNamesSchema = z.object({
  connection: z.string(),
  model: z.string(),
});

/**
 * The image model was cleared because its connection was removed. `removed`
 * is the one that was set; `fallback` is the one the next image sets as the
 * app's pick, or null where nothing connected makes images.
 */
export const ImageModelResetSchema = z.object({
  fallback: ImageModelNamesSchema.extend({
    uri: AIGatewayModelURI.Schema,
  }).nullable(),
  removed: ImageModelNamesSchema,
});

export type ImageModelReset = z.output<typeof ImageModelResetSchema>;
