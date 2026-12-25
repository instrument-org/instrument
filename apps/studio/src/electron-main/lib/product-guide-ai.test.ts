// turn end, regenerating: packages/ai-gateway/src/lib/providers/metadata.ts, packages/ai-gateway/src/lib/image-capabilities.ts, packages/ai-gateway/src/lib/video-models.ts, packages/ai-gateway/src/lib/get-ai-sdk-image-model.ts, packages/ai-gateway/src/lib/get-ai-sdk-web-search-model.ts, packages/ai-gateway/src/lib/model-choices.ts, apps/studio/src/shared/dictation.ts, packages/workspace/system-skills/instrument-guide/ai.md
// The guide holds what a person can see, do or fix, never how the app decides:
// tables come from the runtime's own constants, and prose read from none stays
// minimal, with no fallback orders, retry counts, sizes or other mechanics.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import {
  defaultImageModel,
  EFFORT_LABELS,
  FAST_OFF,
  FAST_OFF_OTHERWISE,
  getAllProviderMetadata,
  knownImageModels,
  defaultVideoModel,
  knownVideoModels,
  makesImages,
  makesVideo,
  type ProviderMetadata,
  SENDABLE_EFFORTS,
} from "@instrument-org/ai-gateway";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";

import { settingsTargetOf } from "@/client/components/settings/settings-index";
import {
  DICTATION_LANGUAGES,
  dictationModelFor,
  dictationModelMb,
} from "@/shared/dictation";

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

function sourcesSection(sources: ProviderMetadata[]): string[] {
  const rows = sources
    .map((source) => ({ added: addedBy(source), source }))
    .toSorted(
      (a, b) =>
        a.added[0] - b.added[0] || a.source.name.localeCompare(b.source.name),
    )
    .map(
      ({ added, source }) =>
        `| ${source.name} | ${source.description} | ${added[1]} | ${makesImages(source.type) ? "yes" : "no"} | ${makesVideo(source.type) ? "yes" : "no"} | ${source.tags.includes("webSearch") ? "yes" : "no"} |`,
    );
  return [
    `Every source a chat's model can come from, as the Providers page names it. A key or a local server is added with ${settingLink("Add an AI provider", "add-provider")}; a service not listed works only as **Another server** there, by its OpenAI-compatible address, and is then called Custom OpenAI-Compatible Provider.`,
    "",
    "| Source | What it is | Added by | Images | Videos | Web search |",
    "| --- | --- | --- | --- | --- | --- |",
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
      `| ${source.name} | ${type === "openrouter" ? "Its images catalog" : models} |`,
    ];
  });
  const none = sources
    .filter((source) => !makesImages(source.type))
    .map((source) => source.name)
    .join(", ");
  return [
    `Chats make images only with the ${settingLink("Image model", "image-model")}: when its source is signed out or gone, the image fails. With none chosen, Instrument picks one from what's connected, and the person changes it there.`,
    "",
    "| Source | Image models, in the picker's order |",
    "| --- | --- |",
    ...rows,
    "",
    `No images: ${none}.`,
  ];
}

function videosSection(sources: ProviderMetadata[]): string[] {
  const rows = sources.flatMap((source) => {
    const type = source.type;
    if (!makesVideo(type)) {
      return [];
    }
    const picked = defaultVideoModel(type);
    const models =
      type === "openrouter" || type === "vercel"
        ? `Its videos catalog; ${picked.name} (default)`
        : knownVideoModels(type)
            .map(
              (model) =>
                model.name + (model.id === picked.id ? " (default)" : ""),
            )
            .join(", ");
    return [`| ${source.name} | ${models} |`];
  });
  return [
    `Chats make videos only with the ${settingLink("Video model", "video-model")}, on the person's own connection. The other sources make none, Instrument's AI among them.`,
    "",
    "| Source | Video models, in the picker's order |",
    "| --- | --- |",
    ...rows,
  ];
}

function searchSection(sources: ProviderMetadata[]): string[] {
  const none = sources
    .filter((source) => !source.tags.includes("webSearch"))
    .map((source) => source.name)
    .join(", ");
  return [
    "Any chat can search the web, whatever its model. The Web search column above says which sources run searches themselves.",
    "",
    "- A chat on a Claude or Grok subscription searches inside its own reply; Grok's searches X too.",
    "- With a Grok subscription signed in, any chat can search posts on X.",
    `- Sources that don't run searches themselves: ${none}.`,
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
    "Thinking levels and Fast are on a model's sliders button in the picker (Change effort and speed). A model shows only the levels it offers, up to its source's below; a model with one level has no choice.",
    "",
    "| Source | Levels, at most |",
    "| --- | --- |",
    ...rows,
    "",
    `No thinking levels and no Fast: ${none}.`,
    "",
    "Fast shows only for models that offer it. On a Claude subscription Fast can be off, the row saying why:",
    "",
    ...fastOff,
  ];
}

function dictationSection(): string[] {
  const names = (codes: readonly { name: string }[]) =>
    codes.map(({ name }) => name).join(", ");
  const inEuropean = DICTATION_LANGUAGES.filter(
    ({ code }) => dictationModelFor(code) === "european",
  );
  return [
    `Dictation can run on this computer, without an account or a connection and without using a plan. It takes a download, which the person starts from the mic or in ${settingLink("Dictation on this computer", "dictation-here")}, and the recordings stay on the computer. The download is for the language picked: ${dictationModelMb("english")} MB for English, ${dictationModelMb("european")} MB for ${names(inEuropean)} together, ${dictationModelMb("hindi")} MB for Hindi, and ${dictationModelMb("multilingual")} MB for Japanese, Several languages and Auto-detect together, which only a Mac with Apple silicon can download. In English on a Mac with Apple silicon the words show while they talk; otherwise they arrive at Stop. Remove, in the same row, deletes the download. A language that isn't downloaded needs the person signed in to Instrument; their own subscriptions and keys don't provide it. Set the language in ${settingLink("Dictation language", "dictation-language")}; Auto-detect, the default, works out the language as the person speaks, and Several languages is for more than one language in the same recording. The languages it offers: ${names(DICTATION_LANGUAGES)}.`,
  ];
}

function productGuideAI(): string {
  const sources = getAllProviderMetadata();
  const sections: [string, string[]][] = [
    ["Sources", sourcesSection(sources)],
    ["Images", imagesSection(sources)],
    ["Videos", videosSection(sources)],
    ["Web search", searchSection(sources)],
    ["Thinking and Fast", thinkingSection(sources)],
    ["Dictation", dictationSection()],
  ];
  return [
    "<!-- Generated by apps/studio/src/electron-main/lib/product-guide-ai.test.ts from the app's own provider tables. Do not edit by hand: run `pnpm fix`. -->",
    "",
    "# AI sources, images, videos, search, thinking and dictation",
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
