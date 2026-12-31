import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  fetchModelResultsForProviders,
  noopModelCache,
} from "@instrument-org/ai-gateway";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AIProviderConfigIdSchema,
  APP_NAME_SLUG,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { accessSync, constants, existsSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { z } from "zod";

import { env } from "../scripts/lib/env";
import { workspaceLayout } from "../src/lib/workspace-layout";
import { type UsageSummary } from "../src/lib/usage-summary-compute";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../src/schemas/paths";
import { type WorkspacePlaces } from "../src/lib/workspace-places";
import { EVAL_MACHINE_DIR_NAME } from "./lib/run-record";
import { freshRuntimeDir, sharedRuntimeDir } from "./lib/workspace-cleanup";
import { newDeviceId } from "../src/lib/records/device-id";

/**
 * Color is off unless a terminal is going to read it. Every consumer of this
 * output so far has been a pipe -- a run filtered through `rg`, a log file
 * parsed afterwards -- and an escape sequence inside a line the reader is
 * matching on is a filter that silently returns nothing.
 */
const useColor =
  env.FORCE_COLOR !== undefined ||
  (env.NO_COLOR === undefined && process.stdout.isTTY);

const color = (code: string) => (useColor ? code : "");

export const c = {
  cyan: color("[36m"),
  dim: color("[2m"),
  green: color("[32m"),
  red: color("[31m"),
  reset: color("[0m"),
  yellow: color("[33m"),
};

let humanStream: NodeJS.WritableStream = process.stdout;

/** The places a report of the workspace kept in `absoluteWorkspaceDir` reads it with. */
export function reportPlaces(absoluteWorkspaceDir: string): WorkspacePlaces {
  const layout = workspaceLayout(absoluteWorkspaceDir);
  return {
    appVersion: "0.0.0-test",
    deviceId: newDeviceId(),
    nodeExecEnv: {},
    // A workspace the person picked, which is what makes its top level
    // theirs: its Files folder is then where finished work goes, as it is
    // for anyone who picked where their Instrument folder is kept. Without this a run measures the fallback,
    // and nothing measures what the prompt actually tells the agent.
    outputDir: AbsolutePathSchema.parse(absoluteWorkspaceDir),
    pnpmBinPath: AbsolutePathSchema.parse("/usr/bin/pnpm"),
    registryDir: WorkspaceDirSchema.parse(resolveRegistryDir()),
    rootDir: WorkspaceDirSchema.parse(absoluteWorkspaceDir),
    // The run's own when it was a `--fresh-runtime` run that kept it.
    runtimeDir: AbsolutePathSchema.parse(
      existsSync(freshRuntimeDir(absoluteWorkspaceDir))
        ? freshRuntimeDir(absoluteWorkspaceDir)
        : sharedRuntimeDir(),
    ),
    systemSkillsDir: AbsolutePathSchema.parse(
      path.join(absoluteWorkspaceDir, "system-skills"),
    ),
    chatsDir: AbsolutePathSchema.parse(layout.chatsDir),
    uvBinPath: AbsolutePathSchema.parse("/usr/bin/uv"),
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(absoluteWorkspaceDir, EVAL_MACHINE_DIR_NAME, "work"),
    ),
    userDataDir: AbsolutePathSchema.parse(
      path.join(absoluteWorkspaceDir, EVAL_MACHINE_DIR_NAME),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(absoluteWorkspaceDir, EVAL_MACHINE_DIR_NAME),
    ),
  };
}

/**
 * Approximate, and marked as such wherever it is printed: only OpenRouter
 * models have a price here at all, and a provider that reports no cache detail
 * is billed as if every input token were fresh. It is the difference between
 * knowing a suite cost roughly ten dollars and knowing only that it produced
 * four million tokens.
 */
export function formatCost(usd: number): string {
  if (usd < 0.01) {
    return `$${usd.toFixed(4)}`;
  }
  return `$${usd.toFixed(2)}`;
}

export function formatNumber(num: number): string {
  if (num >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return num.toString();
}

export function resolveRegistryDir(): string {
  return env.APP_REGISTRY_DIR_PATH
    ? path.resolve(env.APP_REGISTRY_DIR_PATH)
    : path.resolve(import.meta.dirname, "../../../registry");
}

export function setHumanOutputStream(stream: NodeJS.WritableStream): void {
  humanStream = stream;
}

/**
 * Everything written for a person to read. `--json` moves it to stderr so that
 * stdout carries the report and nothing else, which is what lets a caller pipe
 * a run straight into a parser.
 */
export function write(text: string): void {
  humanStream.write(text);
}

const PROVIDER_MAP: {
  envKey: keyof typeof env;
  type: AIGatewayProviderConfig.Type["type"];
}[] = [
  { envKey: "APP_OPENAI_API_KEY", type: "openai" },
  { envKey: "APP_OPENROUTER_API_KEY", type: "openrouter" },
  { envKey: "APP_ANTHROPIC_API_KEY", type: "anthropic" },
  { envKey: "APP_GOOGLE_API_KEY", type: "google" },
  { envKey: "APP_AI_GATEWAY_API_KEY", type: "vercel" },
  { envKey: "APP_ZAI_API_KEY", type: "z-ai" },
  { envKey: "APP_CEREBRAS_API_KEY", type: "cerebras" },
  { envKey: "APP_GROQ_API_KEY", type: "groq" },
  { envKey: "APP_OPENCODE_GO_API_KEY", type: "opencode-go" },
  { envKey: "APP_OPENCODE_ZEN_API_KEY", type: "opencode-zen" },
];

/**
 * Every model the configured providers can actually run, newest first.
 *
 * Asked live rather than kept in a list here, because the point of the listing
 * is to be current: a model this project would want to test against today is
 * one that shipped after whatever a constant in this repo was last edited. A
 * restricted model is one this account cannot run, so it is left out rather
 * than offered to a run that would fail on its first request.
 */
export async function listConfiguredModels(
  pattern?: string,
): Promise<AIGatewayModel.Type[]> {
  const results = await fetchModelResultsForProviders(buildProviderConfigs(), {
    captureException: () => {
      return;
    },
    modelCache: noopModelCache,
  });
  const needle = pattern?.toLowerCase();
  return results
    .flatMap((result) => (result.ok ? result.value : []))
    .filter((model) => model.restricted === undefined)
    .filter(
      (model) =>
        !needle || `${model.uri} ${model.name}`.toLowerCase().includes(needle),
    )
    .toSorted(
      (a, b) =>
        (b.releasedAt ?? "").localeCompare(a.releasedAt ?? "") ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Workers AI is an `openai-compatible` provider whose base URL names the
 * Cloudflare account: that is the type whose model listing knows the
 * models/search API, and the base URL is what the gateway matches on to apply
 * the stream repair. Its own config id keeps it apart from any other
 * OpenAI-compatible endpoint configured at the same time.
 */
const WORKERS_AI_CONFIG_ID = "workers-ai-config-id";

/**
 * How this model is spelled on the command line: the string that goes after
 * `--model`, ready to copy. A listing whose ids have to be translated before
 * they can be run is a listing nobody uses.
 */
export function modelFlagFor(uri: string): string {
  const canonicalId = uri.split("?")[0] ?? uri;
  if (uri.includes(`providerConfigId=${WORKERS_AI_CONFIG_ID}`)) {
    return `cf:${canonicalId}`;
  }
  if (uri === claudeAccountURI(canonicalId)) {
    return `claude:${canonicalId.slice(CLAUDE_ID_PREFIX.length)}`;
  }
  return uri.includes("provider=openrouter") ? canonicalId : uri;
}

function providerConfigId(type: AIGatewayProviderConfig.Type["type"]): string {
  return `${type}-config-id`;
}

function workersAiBaseURL(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
}

const CLAUDE_ID_PREFIX = "anthropic/claude-";

function claudeAccountURI(canonicalId: string): string {
  return `${canonicalId}?provider=${CLAUDE_ACCOUNT_PROVIDER_CONFIG.type}&providerConfigId=${CLAUDE_ACCOUNT_PROVIDER_CONFIG.id}`;
}

export const modelURI = {
  /** `model` is a Claude model's id without its `claude-`, as `haiku-5.5`. */
  claudeAccount: (model: string) =>
    AIGatewayModelURI.Schema.parse(
      claudeAccountURI(`${CLAUDE_ID_PREFIX}${model}`),
    ),
  openRouter: (model: string) =>
    AIGatewayModelURI.Schema.parse(
      `${model}?provider=openrouter&providerConfigId=${providerConfigId("openrouter")}`,
    ),
  /** `model` is a Workers AI id with the `@cf/` prefix already stripped. */
  workersAi: (model: string) =>
    AIGatewayModelURI.Schema.parse(
      `${model}?provider=openai-compatible&providerConfigId=${WORKERS_AI_CONFIG_ID}`,
    ),
};

export interface OpenRouterCatalog {
  /** Moving alias slug -> the build it stood for at run time. */
  aliasTargets: Map<string, string>;
  /** A model the run asks through OpenRouter, by its slug. */
  priceFor: (slug: string) => ModelPrice | undefined;
  /**
   * Any model OpenRouter lists, by its slug, for the searches a run pays for
   * whatever model it asks.
   */
  searchPriceFor: (slug: string) => ModelPrice | undefined;
}

/** Per-token USD, as OpenRouter states it. */
export interface ModelPrice {
  cacheRead?: number;
  cacheWrite?: number;
  completion: number;
  prompt: number;
}

/**
 * What one run's tokens cost, each billed at its own rate. Cached reads are
 * the bulk of an agent's input and bill at a tenth of a fresh token or less,
 * so pricing them all at the prompt rate overstates a long run several times
 * over and hides whether a change moved cost or only moved tokens.
 *
 * Providers disagree on whether `noCacheTokens` includes the cache write, so
 * fresh input is what remains of the total after reads and writes.
 */
export function costOfUsage(
  usage: Pick<UsageSummary, "inputTokens" | "outputTokens"> & {
    inputTokenDetails: Pick<
      UsageSummary["inputTokenDetails"],
      "cacheReadTokens" | "cacheWriteTokens"
    >;
  },
  price: ModelPrice,
): number {
  const { cacheReadTokens, cacheWriteTokens } = usage.inputTokenDetails;
  const fresh = Math.max(
    0,
    usage.inputTokens - cacheReadTokens - cacheWriteTokens,
  );
  return (
    fresh * price.prompt +
    cacheReadTokens * (price.cacheRead ?? price.prompt) +
    cacheWriteTokens * (price.cacheWrite ?? price.prompt) +
    usage.outputTokens * price.completion
  );
}

/**
 * Whether running this model spends metered credits.
 *
 * Workers AI is the one provider evals treat as unmetered, so it is the free
 * side of the line and everything else is the paid side. The
 * question is asked before a run starts rather than reported after it, since a
 * bill is not a result you can decline once it arrives.
 */
export function isPaidModel(uri: string): boolean {
  return !uri.includes(`providerConfigId=${WORKERS_AI_CONFIG_ID}`);
}

const NumericStringSchema = z
  .string()
  .transform((value) => Number.parseFloat(value))
  .pipe(z.number().finite());

const OpenRouterModelListSchema = z.object({
  data: z.array(
    z.object({
      alias_target: z.object({ slug: z.string() }).nullish(),
      id: z.string(),
      pricing: z
        .object({
          completion: NumericStringSchema,
          input_cache_read: NumericStringSchema.optional(),
          input_cache_write: NumericStringSchema.optional(),
          prompt: NumericStringSchema,
        })
        .nullish(),
    }),
  ),
});

const NO_PRICES = new Map<string, ModelPrice>();

const emptyOpenRouterCatalog: OpenRouterCatalog = {
  aliasTargets: new Map(),
  priceFor: (slug) => NO_PRICES.get(slug),
  searchPriceFor: (slug) => NO_PRICES.get(slug),
};

export function buildProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const cacheIdentifier = `${APP_NAME_SLUG}-evals`;
  const configs: AIGatewayProviderConfig.Type[] = [
    // Uncomment to test with Ollama
    // {
    //   apiKey: "ollama",
    //   cacheIdentifier,
    //   id: providerConfigId("ollama"),
    //   type: "ollama",
    // },
  ];

  for (const { envKey, type } of PROVIDER_MAP) {
    const apiKey = env[envKey];
    if (apiKey) {
      configs.push({
        apiKey,
        cacheIdentifier,
        id: AIProviderConfigIdSchema.parse(providerConfigId(type)),
        type,
      });
    }
  }

  // The same config Studio builds for a signed-in user, so a run can go
  // through the platform gateway the way production does: its model swap, its
  // billing, and the request shape it forwards.
  if (env.APP_AI_API_KEY && env.APP_AI_BASE_URL) {
    configs.push({
      ...OUR_PROVIDER_CONFIG,
      apiKey: env.APP_AI_API_KEY,
      baseURL: env.APP_AI_BASE_URL,
    });
  }

  // A plan Studio signs in to with ChatGPT, under the fixed id
  // `chatgpt-account`. The app gives each account an id of its own, so a model
  // URI copied from a real transcript needs its `providerConfigId` swapped.
  if (env.APP_CHATGPT_ACCOUNT_TOKEN) {
    configs.push({
      ...CHATGPT_ACCOUNT_PROVIDER_CONFIG,
      apiKey: env.APP_CHATGPT_ACCOUNT_TOKEN,
      cacheIdentifier: "chatgpt-account",
      id: AIProviderConfigIdSchema.parse("chatgpt-account"),
    });
  }

  // A Claude account, run through the Claude Code CLI this path names, as
  // Studio does once it finds the CLI signed in. Read as it stands, since a
  // run on a Claude account sets it to the CLI it found (`findClaudeCode`).
  const claudeCodePath = process.env.APP_CLAUDE_CODE_PATH;
  if (claudeCodePath) {
    configs.push({
      ...CLAUDE_ACCOUNT_PROVIDER_CONFIG,
      apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
      configDir: env.APP_CLAUDE_CONFIG_DIR,
      executablePath: withRealHome(claudeCodePath),
      id: AIProviderConfigIdSchema.parse(CLAUDE_ACCOUNT_PROVIDER_CONFIG.id),
    });
  }

  if (env.CLOUDFLARE_WORKERS_AI_API_KEY && env.CLOUDFLARE_ACCOUNT_ID) {
    configs.push({
      apiKey: env.CLOUDFLARE_WORKERS_AI_API_KEY,
      baseURL: workersAiBaseURL(env.CLOUDFLARE_ACCOUNT_ID),
      cacheIdentifier,
      displayName: "Workers AI",
      id: AIProviderConfigIdSchema.parse(WORKERS_AI_CONFIG_ID),
      type: "openai-compatible",
    });
  }

  return configs;
}

/**
 * The `claude` this computer has, for a run on the Claude account that was
 * not told which to use: the first on the PATH, else the one Claude Code's own
 * installer puts in the user's real home, which is not the run's.
 */
export function findClaudeCode(): string | undefined {
  return [
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
    path.join(userInfo().homedir, ".local", "bin"),
  ]
    .map((dir) => path.join(dir, "claude"))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

/**
 * The CLI, started with the user's real home rather than the run's sandboxed
 * one. Claude Code finds its sign-in by `HOME` (and `CLAUDE_CONFIG_DIR` names
 * a different sign-in altogether), so under the sandbox it reads as signed
 * out. The CLI runs with every built-in tool off, so it touches nothing there
 * but its own state.
 */
function withRealHome(executablePath: string) {
  const wrapper = path.join(tmpdir(), "instrument-evals-claude-real-home.sh");
  writeFileSync(
    wrapper,
    `#!/bin/sh\nHOME=${JSON.stringify(userInfo().homedir)} exec ${JSON.stringify(executablePath)} "$@"\n`,
    { mode: 0o755 },
  );
  return wrapper;
}

/**
 * One unauthenticated GET answers two questions a run cannot answer for itself.
 *
 * OpenRouter's moving aliases (`~anthropic/claude-sonnet-latest`) are what keep
 * the eval model set current without anyone editing it, and they are also why a
 * result on its own no longer says what it was produced against. The same
 * response carries per-token prices, which is the only place a token count can
 * be turned into the number anyone actually budgets in.
 *
 * Degrades to an empty catalog on any failure: knowing which build answered and
 * what it cost is worth printing, never worth failing a run over.
 */
export async function fetchOpenRouterCatalog(
  modelURIs: string[],
): Promise<OpenRouterCatalog> {
  // Only the models actually running through OpenRouter. Several Workers AI ids
  // are also OpenRouter slugs (`openai/gpt-oss-120b`, `zai-org/glm-5.3`), so
  // pricing them off this list bills a free run at another provider's rate.
  // Its searches are priced off the list whatever model the run asks.
  const slugs = modelURIs
    .filter((uri) => uri.includes("provider=openrouter"))
    .map((uri) => uri.split("?")[0] ?? uri);

  try {
    const response = await fetch("https://openrouter.ai/api/v1/models");
    const body: unknown = await response.json();
    const parsed = OpenRouterModelListSchema.parse(body);

    const targets = new Map(
      parsed.data.flatMap((model) =>
        model.alias_target ? [[model.id, model.alias_target.slug]] : [],
      ),
    );
    const prices = new Map(
      parsed.data.flatMap(({ id, pricing }) =>
        pricing
          ? [
              [
                id,
                {
                  cacheRead: pricing.input_cache_read,
                  cacheWrite: pricing.input_cache_write,
                  completion: pricing.completion,
                  prompt: pricing.prompt,
                } satisfies ModelPrice,
              ] as const,
            ]
          : [],
      ),
    );

    return {
      aliasTargets: new Map(
        slugs.flatMap((slug) => {
          const target = targets.get(slug);
          return target && slug.startsWith("~")
            ? [[slug, target] as const]
            : [];
        }),
      ),
      // An alias carries its own pricing, so the fallback is only reached for a
      // slug the list does not know at all.
      priceFor: (slug) =>
        slugs.length === 0
          ? undefined
          : (prices.get(slug) ?? prices.get(targets.get(slug) ?? "")),
      searchPriceFor: (slug) =>
        prices.get(slug) ?? prices.get(targets.get(slug) ?? ""),
    };
  } catch {
    return emptyOpenRouterCatalog;
  }
}
