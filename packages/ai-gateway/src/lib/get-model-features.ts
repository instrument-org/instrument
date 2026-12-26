import { type AIGatewayModel } from "../schemas/model";

/**
 * What a model reads and writes, for a list that names its models and says no
 * more: by the id, or `declaresImages` where the list does say that much.
 *
 * An id no rule knows is taken to read images, marked as an assumption. A
 * model wrongly taken for blind is shown nothing, with no way for the agent to
 * find out, while one wrongly taken to see refuses the image, and the chat
 * goes on without it.
 */
export function featuresByModelId(
  canonicalId: AIGatewayModel.CanonicalId,
  { declaresImages }: { declaresImages?: boolean } = {},
): Pick<AIGatewayModel.Type, "assumesImageInput" | "features"> {
  const known = knownFeatures(canonicalId);
  const features = known ?? UNKNOWN_MODEL_FEATURES;
  if (declaresImages === undefined && known !== undefined) {
    return { features };
  }
  const others = features.filter((feature) => feature !== "inputImage");
  return declaresImages === false
    ? { features: others }
    : {
        features: [...others, "inputImage"],
        ...(declaresImages === undefined && { assumesImageInput: true }),
      };
}

const UNKNOWN_MODEL_FEATURES: AIGatewayModel.ModelFeatures[] = [
  "inputText",
  "outputText",
  "tools",
];

export function getModelFeatures(
  canonicalId: AIGatewayModel.CanonicalId,
): AIGatewayModel.ModelFeatures[] {
  return knownFeatures(canonicalId) ?? UNKNOWN_MODEL_FEATURES;
}

function knownFeatures(
  canonicalId: AIGatewayModel.CanonicalId,
): AIGatewayModel.ModelFeatures[] | undefined {
  if (canonicalId.startsWith("claude-")) {
    return ["inputText", "outputText", "tools", "inputImage"];
  }

  if (canonicalId.startsWith("gemini-")) {
    return [
      "inputAudio",
      "inputFile",
      "inputVideo",
      "inputImage",
      "inputText",
      "outputText",
      "tools",
    ];
  }

  if (/^gpt-\d+/.test(canonicalId) || canonicalId.startsWith("o-")) {
    return ["inputFile", "inputImage", "inputText", "outputText", "tools"];
  }

  if (canonicalId.startsWith("grok-")) {
    return ["inputText", "outputText", "tools", "inputImage"];
  }

  if (canonicalId.startsWith("llama-4")) {
    return ["inputText", "outputText", "tools", "inputImage"];
  }

  if (canonicalId.startsWith("glm") && canonicalId.endsWith("v")) {
    return ["inputText", "outputText", "tools", "inputImage"];
  }

  return undefined;
}
