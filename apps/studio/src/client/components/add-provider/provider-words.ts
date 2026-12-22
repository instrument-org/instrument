import { type AddableProvider } from "@/client/atoms/provider-metadata";
import { type MediaKind } from "@/client/lib/media-kind";

/** What adding a provider is called, by what it is for. */
export const ADD_PROVIDER_TITLES: Record<"chat" | MediaKind, string> = {
  chat: "Add an AI provider",
  image: "Add an image provider",
  video: "Add a video provider",
};

/** The row for a server the app has no name for. */
export const OTHER_SERVER = "Another server";

/** "A, B and C": British English, for no comma before the "and". */
export const wordList = new Intl.ListFormat("en-GB");

/** The models named beside a provider: "Kling 4.0, Muse Video 2.0 and more". */
export function modelsLine({
  hasMore,
  names,
}: NonNullable<AddableProvider["mediaModels"][MediaKind]>): string {
  return hasMore ? `${names.join(", ")} and more` : wordList.format(names);
}

/** What the page that adds this provider is called, and the line under it. */
export function providerPageWords(
  { description, mediaModels, name, requiresAPIKey, type }: AddableProvider,
  { isPasting, makes }: { isPasting: boolean; makes: MediaKind | undefined },
): { line: string; title: string } {
  if (type === "openai-compatible") {
    return {
      line: "Any server that works with the OpenAI API.",
      title: "Add a server",
    };
  }
  const models = makes && mediaModels[makes];
  return {
    line: models
      ? `Make ${makes}s with ${modelsLine(models)}.`
      : `${description}.`,
    title:
      !requiresAPIKey || (type === "openrouter" && !isPasting)
        ? `Connect ${name}`
        : `Add ${/^(?:[aeio]|x)/i.test(name) ? "an" : "a"} ${name} key`,
  };
}
