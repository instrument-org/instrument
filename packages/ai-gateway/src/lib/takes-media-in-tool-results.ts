import { type AIGatewayModel } from "../schemas/model";
import { openCodeEndpoint } from "./opencode";
import { getProviderMetadata } from "./providers/metadata";

/**
 * Whether a tool result can carry an image or a file to this model beside its
 * text, or only text (`docs/findings/multipart-tool-results-and-the-split.md`).
 */
export function takesMediaInToolResults({
  params: { provider },
  providerId,
}: Pick<AIGatewayModel.Type, "params" | "providerId">): boolean {
  if (provider === "opencode-go" || provider === "opencode-zen") {
    // Its other endpoints are the ones OpenAI, Anthropic and Google serve.
    return openCodeEndpoint(provider, providerId) !== "chat";
  }
  return getProviderMetadata(provider).quirks.supportsMultipartToolResults;
}
