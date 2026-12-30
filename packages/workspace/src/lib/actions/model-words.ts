import { getProviderMetadata } from "@instrument-org/ai-gateway/electron";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";

/**
 * A model as the action log names it: its name and the provider it runs
 * through, `openai/gpt-5.1 via ChatGPT`, so one model through two providers
 * reads as two. The rest of its address names the provider's setup on this
 * computer and is left out.
 */
export function modelWords(uri: string): string {
  const parsed = AIGatewayModelURI.parse(uri);
  if (!parsed.ok) {
    return uri.split("?")[0] ?? uri;
  }
  const { author, canonicalId, params } = parsed.value;
  return `${author}/${canonicalId} via ${getProviderMetadata(params.provider).name}`;
}
