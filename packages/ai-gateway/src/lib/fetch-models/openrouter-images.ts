import { Result } from "typescript-result";
import { z } from "zod";

import { type AIGatewayImageModel } from "../../schemas/image-model";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { TypedError } from "../errors";
import { fetchJson } from "../fetch-json";
import { type KnownImageModel } from "../image-capabilities";
import { openAICompatibleURL } from "../providers/openai-compatible-url";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

// Read loosely: a setting this client cannot read loses that setting, and an
// entry it cannot read is dropped, rather than the catalog failing whole.
const EnumParameterSchema = z
  .object({ values: z.array(z.string()) })
  .optional()
  .catch(undefined);

const OpenRouterImageModelSchema = z.object({
  architecture: z
    .object({
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .optional()
    .catch(undefined),
  id: z.string(),
  name: z.string(),
  supported_parameters: z
    .object({
      aspect_ratio: EnumParameterSchema,
      background: EnumParameterSchema,
      quality: EnumParameterSchema,
    })
    .nullish()
    .catch(undefined),
});

const OpenRouterImageModelsResponseSchema = z.object({
  data: z.array(z.unknown()),
});

/**
 * The image models an OpenRouter key runs, from OpenRouter's images catalog
 * (`/images/models`), which names the settings each takes. Fetched through
 * `fetchJson`, so a list read within the hour is not asked for again.
 */
export function fetchOpenRouterImageModels(
  config: AIGatewayProviderConfig.Type,
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  setProviderAuthHeaders(headers, config);
  return Result.gen(function* () {
    const data = yield* fetchJson({
      headers,
      url: openAICompatibleURL({ config, path: "/images/models" }),
    });
    return yield* parseOpenRouterImageModels(data);
  });
}

/**
 * The catalog's entries a prompt can make a picture from: each makes images
 * from text, and is not a batch variant, which answers within hours.
 */
export function parseOpenRouterImageModels(data: unknown) {
  return Result.try(
    () => OpenRouterImageModelsResponseSchema.parse(data),
    (error) =>
      new TypedError.Parse("Failed to validate OpenRouter's image models", {
        cause: error,
      }),
  ).map(({ data: entries }) =>
    entries.flatMap((raw): KnownImageModel[] => {
      const parsed = OpenRouterImageModelSchema.safeParse(raw);
      if (!parsed.success) {
        return [];
      }
      const entry = parsed.data;
      const slash = entry.id.indexOf("/");
      const maker = entry.id.slice(0, Math.max(0, slash)).replace(/^~/, "");
      const canonicalId = entry.id.slice(slash + 1);
      const inputs = entry.architecture?.input_modalities;
      const outputs = entry.architecture?.output_modalities;
      if (
        slash === -1 ||
        !maker ||
        !canonicalId ||
        canonicalId.endsWith(":batch") ||
        (inputs !== undefined && !inputs.includes("text")) ||
        (outputs !== undefined && !outputs.includes("image"))
      ) {
        return [];
      }
      return [
        {
          canonicalId,
          id: entry.id,
          maker,
          // OpenRouter writes the maker into the name ("OpenAI: GPT Image 2.6 Flare").
          name: entry.name.replace(/^[^:]+:\s+/, ""),
          params: paramsOf(entry.supported_parameters ?? undefined),
        },
      ];
    }),
  );
}

function paramsOf(
  supported: z.output<
    typeof OpenRouterImageModelSchema
  >["supported_parameters"],
): AIGatewayImageModel.Params {
  const params: AIGatewayImageModel.Params = {};
  // `auto` leaves the shape to the model, as leaving the setting out does.
  const ratios = supported?.aspect_ratio?.values.filter(
    (value) => value !== "auto",
  );
  if (ratios && ratios.length > 0) {
    params.aspectRatio = { values: ratios, via: "standard" };
  }
  if (supported?.background && supported.background.values.length > 0) {
    params.background = {
      values: supported.background.values,
      via: "providerOption",
    };
  }
  if (supported?.quality && supported.quality.values.length > 0) {
    params.quality = {
      values: supported.quality.values,
      via: "providerOption",
    };
  }
  return params;
}
