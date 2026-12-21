// turn end, regenerating: packages/ai-gateway/src/lib/providers/metadata.ts, packages/ai-gateway/src/lib/image-capabilities.ts, packages/ai-gateway/src/lib/get-ai-sdk-image-model.ts, packages/ai-gateway/src/lib/get-ai-sdk-web-search-model.ts, packages/ai-gateway/src/lib/model-choices.ts, apps/studio/src/shared/dictation.ts, packages/workspace/system-skills/instrument-guide/ai.md
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import {
  defaultImageModel,
  EFFORT_LABELS,
  FAST_OFF,
  FAST_OFF_OTHERWISE,
  FIRST_IMAGE_MODEL_ORDER,
  getAllProviderMetadata,
  getProviderMetadata,
  knownImageModels,
  makesImages,
  PROVIDER_TYPE_PRIORITY,
  type ProviderMetadata,
  SENDABLE_EFFORTS,
} from "@instrument-org/ai-gateway";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";

import { settingsTargetOf } from "@/client/components/settings/settings-index";
import { DICTATION_LANGUAGES } from "@/shared/dictation";

const GUIDE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace/system-skills/instrument-guide",
);

/** A row of Settings as a link, refusing one the app doesn't have. */
function settingLink(label: string, id: string): string {
  if (settingsTargetOf(id).kind === "search") {
    throw new Error(`Settings has no row ${id}`);
  }
  return `[${label}](instrument://settings/${id})`;
}

const SUBSCRIPTIONS = new Set<AIProviderType>([
  "chatgpt-account",
  "claude-account",
  "grok-account",
]);

/** How a source is added, and its group's place in the list. */
function addedBy(source: ProviderMetadata): [order: number, words: string] {
  if (source.type === OUR_MODELS.providerType) {
    return [0, `Instrument account: ${settingLink("Account", "account")}`];
  }
  if (SUBSCRIPTIONS.has(source.type)) {
    return [
      1,
      `Sign-in to the person's subscription: ${settingLink(`${source.name} account`, source.type)}`,
    ];
  }
  if (!source.requiresAPIKey) {
    return [
      3,
      `Local server, no key; ${source.api.defaultBaseURL} unless changed`,
    ];
  }
  if (source.type === "openai-compatible") {
    return [4, "Base URL of any OpenAI-compatible server, key optional"];
  }
  return [2, "Key"];
}

const names = (types: readonly AIProviderType[]) =>
  types.map((type) => getProviderMetadata(type).name).join(", ");

function sourcesSection(sources: ProviderMetadata[]): string[] {
  const rows = sources
    .map((source) => ({ added: addedBy(source), source }))
    .toSorted(
      (a, b) =>
        a.added[0] - b.added[0] || a.source.name.localeCompare(b.source.name),
    )
    .map(
      ({ added, source }) =>
        `| ${source.name} | ${source.description} | ${added[1]} | ${makesImages(source.type) ? "yes" : "no"} | ${source.tags.includes("webSearch") ? "yes" : "no"} |`,
    );
  return [
    `Every source a chat's model can come from, as the Providers page names it. A key or a local server is added with ${settingLink("Add an AI provider", "add-provider")}; a service not listed works only through Custom OpenAI-Compatible Provider.`,
    "",
    "| Source | What it is | Added by | Images | Web search |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function imagesSection(sources: ProviderMetadata[]): string[] {
  const rows = sources.flatMap((source) => {
    const type = source.type;
    if (!makesImages(type)) {
      return [];
    }
    const fallback = defaultImageModel(type).id;
    const models = knownImageModels(type)
      .map((model) => model.name + (model.id === fallback ? " (default)" : ""))
      .join(", ");
    return [
      `| ${source.name} | ${type === "openrouter" ? `Its images catalog, read live; ${models} when it can't be read` : models} |`,
    ];
  });
  const none = sources
    .filter((source) => !makesImages(source.type))
    .map((source) => source.name)
    .join(", ");
  return [
    `Chats make images only with the ${settingLink("Image model", "image-model")}. When it can't be reached the image fails, with no other source tried. With none chosen, the first connected source in this order makes them, at its default: ${names(FIRST_IMAGE_MODEL_ORDER)}.`,
    "",
    "| Source | Image models, in the picker's order |",
    "| --- | --- |",
    ...rows,
    "",
    `No images: ${none}.`,
  ];
}

function searchSection(sources: ProviderMetadata[]): string[] {
  const none = sources
    .filter((source) => !source.tags.includes("webSearch"))
    .map((source) => source.name)
    .join(", ");
  return [
    `A search runs on the chat's own source when it searches, otherwise on the first connected source in this order, trying two at most: ${names(PROVIDER_TYPE_PRIORITY)}.`,
    "",
    "- Subscriptions come last, so a chat on another source spends one only when nothing else searches.",
    "- A Claude subscription searches only for chats on it. A second ChatGPT or Grok account never stands in for the first.",
    "- A chat on a Grok subscription searches the web and X inside its own reply.",
    `- No web search: ${none}.`,
  ];
}

function thinkingSection(sources: ProviderMetadata[]): string[] {
  const label = new Map(EFFORT_LABELS);
  const rows = sources.flatMap((source) => {
    const levels = SENDABLE_EFFORTS[source.type];
    return levels
      ? [
          `| ${source.name} | ${levels.map((id) => label.get(id) ?? id).join(", ")} |`,
        ]
      : [];
  });
  const none = sources
    .filter((source) => !SENDABLE_EFFORTS[source.type])
    .map((source) => source.name)
    .join(", ");
  const fastOff = [...Object.values(FAST_OFF), FAST_OFF_OTHERWISE].map(
    ({ note, row }) => `- ${row}: ${note}`,
  );
  return [
    "Thinking levels and Fast are on a model's sliders button in the picker (Change effort and speed). A model shows only the levels it offers of its source's: a subscription's or OpenRouter's models list says which, and Instrument's API for the rest. A model with one level has no choice.",
    "",
    "| Source | Levels, at most |",
    "| --- | --- |",
    ...rows,
    "",
    `No thinking levels and no Fast: ${none}.`,
    "",
    "Fast shows for a model its ChatGPT or Claude subscription lists as fast, or one Instrument's API lists as fast on the sources above. On a Claude subscription Fast can be off, the row saying why:",
    "",
    ...fastOff,
  ];
}

function dictationSection(): string[] {
  return [
    `Set in ${settingLink("Dictation language", "dictation-language")}; Auto-detect, the default, works out the language as the person speaks. The languages it offers: ${DICTATION_LANGUAGES.map(({ name }) => name).join(", ")}.`,
  ];
}

function productGuideAI(): string {
  const sources = getAllProviderMetadata();
  const sections: [string, string[]][] = [
    ["Sources", sourcesSection(sources)],
    ["Images", imagesSection(sources)],
    ["Web search", searchSection(sources)],
    ["Thinking and Fast", thinkingSection(sources)],
    ["Dictation", dictationSection()],
  ];
  return [
    "<!-- Generated by apps/studio/src/electron-main/lib/product-guide-ai.test.ts from the app's own provider tables. Do not edit by hand: run `pnpm fix`. -->",
    "",
    "# AI sources, images, search, thinking and dictation",
    "",
    `Read one section, \`sed -n '/^## Images/,/^## /p'\` on this file; the sections are ${sections.map(([title]) => title).join(", ")}. A subscription is the person's own ChatGPT, Claude or Grok plan; Instrument's AI comes with their Instrument account and plan.`,
    ...sections.flatMap(([title, lines]) => ["", `## ${title}`, "", ...lines]),
    "",
  ].join("\n");
}

it("carries what each AI source does as the app has it", async () => {
  await expect(productGuideAI()).toMatchFileSnapshot(
    path.join(GUIDE_DIR, "ai.md"),
  );
});
