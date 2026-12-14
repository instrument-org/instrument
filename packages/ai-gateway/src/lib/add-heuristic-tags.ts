import { OUR_MODELS } from "@instrument-org/shared";
import { unique } from "radashi";

import { type AIGatewayModel } from "../schemas/model";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { isWorkersAiProviderConfig } from "./fetch-models/parse-workers-ai-base-url";

const MODEL_TAGS: Record<string, AIGatewayModel.ModelTag[]> = {
  "claude-sonnet-5": ["default"],
};

/**
 * Every numbered Grok at or above its recommended floor (4.5), with nothing
 * after the number. Only a recommended model is ranked against the list, so a
 * release under the floor would keep the tag next to the newest one.
 */
const GROK_RELEASE = /^grok-(?:4\.[5-9]|[5-9](?:\.\d+)?)$/;

/** Every numbered GPT Sol, OpenAI's middle tier and the counterpart of Sonnet. */
const GPT_SOL = /^gpt-\d+(?:\.\d+)?-sol$/;

/**
 * An OpenRouter or Vercel AI Gateway key reaches every maker, so it leads with
 * the middle tiers of the two whose models are the state of the art: each
 * numbered Claude Sonnet and GPT Sol, never the `-latest` aliases beside them.
 */
const EVERY_MAKER_DEFAULT = /^(?:claude-sonnet-\d|gpt-\d+(?:\.\d+)?-sol$)/;

/** Every numbered GLM with nothing after the number. */
const GLM_RELEASE = /^glm-\d+(?:\.\d+)?$/;

/**
 * The model each kind of provider leads its list with. A pattern rather than
 * an id where the line is what matters: every Sonnet matches, and
 * `demoteSupersededModels` leaves the tag on the newest one only.
 */
const DEFAULT_MODELS_BY_CONFIG_TYPE: Partial<
  Record<AIGatewayProviderConfig.Type["type"], RegExp>
> = {
  anthropic: /^claude-sonnet-/,
  // Cerebras ids name their maker by prefix, which the canonical id drops:
  // `gpt-oss-120b` lists as `oss-120b`.
  cerebras: /^oss-120b$/,
  "chatgpt-account": GPT_SOL,
  "claude-account": /^claude-sonnet-/,
  // Gemini 3 led with Flash; Gemini 4 names its models for elements, and Neon
  // is the one Google puts forward for coding and agent work.
  google: /^gemini-\d+(?:\.\d+)?-(?:flash|neon)$/,
  "grok-account": GROK_RELEASE,
  groq: /^gpt-oss-120b$/,
  openai: GPT_SOL,
  openrouter: EVERY_MAKER_DEFAULT,
  vercel: EVERY_MAKER_DEFAULT,
  "x-ai": GROK_RELEASE,
  "z-ai": GLM_RELEASE,
};

/** Workers AI is an OpenAI-compatible key, so it is told apart by its address. */
const WORKERS_AI_DEFAULT_MODEL = GLM_RELEASE;

/**
 * Suffixes that name a modality this app cannot drive a coding turn with, even
 * when the model behind them answers tool calls. Matched anywhere in the id so
 * that both a family suffix (`gemini-3-pro-image`) and an infix
 * (`gemini-3.1-flash-live-preview`) are caught.
 */
const NON_CODING_MODALITY =
  /-(?:audio|image|imagine|live|transcribe|tts|video|vision|voice)(?:[-.]|$)/;

/**
 * A weight count spelled into the id, in billions or trillions and with the
 * active count of a sparse model beside it: `qwen3.8-27b`,
 * `qwen3.8-2.4t-a95b`, `llama-3.3-70b-instruct`.
 *
 * An author who publishes weights publishes several sizes of one release, and
 * which size to run is a judgment about the machine serving it rather than
 * about the model. So these stay in the picker and out of the recommendations,
 * where the hosted build of the same release already speaks for the line.
 */
const NAMES_A_WEIGHT_COUNT = /(?:^|-)a?\d+(?:\.\d+)?[bt](?:[-:]|$)/;

/**
 * The generation each family is shipping now, which is what a model has to
 * reach to be put forward at all.
 *
 * Not which release of a family is the current one: `demoteSupersededModels`
 * reads that off the provider's list. So a floor moves when a whole lineup
 * moves, which is why Anthropic's four tiers sit at one number and Haiku, a
 * generation back at 4.5, clears it again when a Haiku 5 ships.
 */
const RECOMMENDED_FLOORS: [prefix: string, floor: number][] = [
  ["claude-fable-", 5],
  ["claude-haiku-", 5],
  ["claude-opus-", 5],
  ["claude-sonnet-", 5],
  ["deepseek-v", 4],
  ["gemini-", 3],
  ["glm-", 5.2],
  ["gpt-", 5.5],
  ["grok-", 4.5],
  ["kimi-k", 2.6],
  ["minimax-m", 3],
  // Qwen folded its coder line into the numbered releases, so the floor reads
  // the release rather than a `-coder` suffix that no longer ships.
  ["qwen", 3.7],
];

/**
 * Releases their author has replaced with a sibling it does not number as a
 * later version, which `demoteSupersededModels` cannot read off the id: Google
 * names each Gemini 4 model for an element, and Neon replaced Argon.
 */
const REPLACED_BY_A_SIBLING = new Set(["gemini-4-argon"]);

/**
 * Lines this app can drive a coding turn with whatever version they name, which
 * is how an alias carrying no release at all (`claude-opus-latest`) stays
 * usable instead of reading as a model we cannot run.
 */
const CODING_PREFIXES = [
  "claude-fable-",
  "claude-haiku-",
  "claude-opus-",
  "claude-sonnet-",
];

/**
 * Tags one model from its id alone, which is as far as a single model can be
 * judged: whether this app can drive a coding turn with it, and whether its
 * release is recent enough to be worth recommending at all.
 *
 * Which release of a line is the current one is a question about the rest of
 * the list, so it is answered where the list is whole:
 * `demoteVariantsOfListedModels` takes `recommended` off a Pro or Fast variant
 * of something already listed, and `demoteSupersededModels` takes it off a
 * release its author has replaced.
 */
export function addHeuristicTags(
  model: AIGatewayModel.Type,
  config: AIGatewayProviderConfig.Type,
): AIGatewayModel.Type {
  const { author, canonicalId } = model;
  const staticTags = MODEL_TAGS[canonicalId] ?? [];
  const dynamicTags = getDynamicTags(canonicalId);

  let tags = [...model.tags, ...dynamicTags, ...staticTags];

  if (REPLACED_BY_A_SIBLING.has(canonicalId)) {
    tags = tags.filter((tag) => tag !== "recommended");
  }

  if (isLegacy(canonicalId)) {
    tags = [...tags.filter((tag) => tag !== "recommended"), "legacy"];
  }

  if (
    (config.type === "openai" || config.type === "openai-compatible") &&
    canonicalId.endsWith("-codex")
  ) {
    tags = tags.filter((tag) => tag !== "recommended" && tag !== "default");
  }

  const defaultModel = isWorkersAiProviderConfig(config)
    ? WORKERS_AI_DEFAULT_MODEL
    : DEFAULT_MODELS_BY_CONFIG_TYPE[config.type];
  if (defaultModel?.test(canonicalId)) {
    tags.push("default");
  }

  if (author === OUR_MODELS.author) {
    tags = [...tags, "recommended", "coding"];
    if (model.providerId === OUR_MODELS.text.id) {
      tags.push("default");
    }
  }

  return {
    ...model,
    tags: unique(tags),
  };
}

function getDynamicTags(
  canonicalId: AIGatewayModel.CanonicalId,
): AIGatewayModel.ModelTag[] {
  if (NON_CODING_MODALITY.test(canonicalId)) {
    return [];
  }

  const tags = getFloorTags(canonicalId);

  return NAMES_A_WEIGHT_COUNT.test(canonicalId)
    ? tags.filter((tag) => tag !== "recommended")
    : tags;
}

function getFloorTags(
  canonicalId: AIGatewayModel.CanonicalId,
): AIGatewayModel.ModelTag[] {
  // Nano is a step under the smallest tier worth putting forward, and it stays
  // usable at whatever version it carries.
  if (canonicalId.startsWith("gpt-") && canonicalId.includes("nano")) {
    return ["coding"];
  }

  if (
    RECOMMENDED_FLOORS.some(([prefix, floor]) =>
      matchesVersionFloor(canonicalId, prefix, floor),
    )
  ) {
    return ["coding", "recommended"];
  }

  if (CODING_PREFIXES.some((prefix) => canonicalId.startsWith(prefix))) {
    return ["coding"];
  }

  // GPT can drive a coding turn from 5 up, half a release below the floor at
  // which it is worth putting forward.
  return matchesVersionFloor(canonicalId, "gpt-", 5) ? ["coding"] : [];
}

function isLegacy(canonicalId: AIGatewayModel.CanonicalId): boolean {
  // OpenAI's reasoning line, retired into GPT-5. The ids run `o1`, `o3-mini`,
  // `o4-mini-high`, with no dash between the letter and the number.
  if (/^o\d/.test(canonicalId)) {
    return true;
  }

  if (canonicalId.startsWith("claude-3")) {
    return true;
  }

  if (
    canonicalId.startsWith("claude-sonnet-4") ||
    canonicalId.startsWith("claude-opus-4")
  ) {
    return true;
  }

  if (
    canonicalId.startsWith("claude-haiku-") &&
    !matchesVersionFloor(canonicalId, "claude-haiku-", 4.5)
  ) {
    return true;
  }

  if (
    /^gemini-\d/.test(canonicalId) &&
    !matchesVersionFloor(canonicalId, "gemini-", 3)
  ) {
    return true;
  }

  if (/^gpt-[34]/.test(canonicalId)) {
    return true;
  }

  // GPT-5.4 unified the Codex and GPT lines, which retired everything below it
  // including the separate `-codex` builds.
  if (
    matchesVersionFloor(canonicalId, "gpt-", 5) &&
    !matchesVersionFloor(canonicalId, "gpt-", 5.4)
  ) {
    return true;
  }

  return false;
}

function matchesVersionFloor(
  modelId: string,
  prefix: string,
  floorVersion: number,
): boolean {
  if (!modelId.startsWith(prefix)) {
    return false;
  }

  const versionPart = modelId.slice(prefix.length);
  const versionMatch = /^(\d+(?:\.\d+)?)/.exec(versionPart);

  if (!versionMatch?.[1]) {
    return false;
  }

  // A letter straight after the digits belongs to the name, not the version:
  // `glm-5v-turbo` is a vision model, not GLM 5.
  if (/^[a-z]/i.test(versionPart.slice(versionMatch[1].length))) {
    return false;
  }

  const version = Number.parseFloat(versionMatch[1]);
  return version >= floorVersion;
}
