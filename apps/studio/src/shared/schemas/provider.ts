import { AIGatewayProviderConfig } from "@instrument-org/ai-gateway/client";
import { z } from "zod";

const ClientAIProviderConfigSchema = AIGatewayProviderConfig.Schema.omit({
  apiKey: true,
}).extend({
  maskedApiKey: z.string(),
});

export type ClientAIProviderConfig = z.output<
  typeof ClientAIProviderConfigSchema
>;
