import { z } from "zod";

import { type PlanRefusal } from "@instrument-org/shared";
import {
  SPEECH_MODELS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";

/**
 * Where a dictation was made, sent with it so the API can say which surfaces
 * people dictate into.
 */
export const DictationSurfaceSchema = z.enum([
  "composer",
  "question-note",
  "report",
]);
export type DictationSurface = z.output<typeof DictationSurfaceSchema>;

/**
 * The languages someone can pick for dictation, by the code the API takes.
 * Leaving it unpicked lets the API detect the language instead.
 */
export const DICTATION_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "es-419", name: "Spanish (Latin America)" },
  { code: "fr", name: "French" },
  { code: "fr-CA", name: "French (Canada)" },
  { code: "de", name: "German" },
  { code: "pt", name: "Portuguese" },
  { code: "pt-BR", name: "Portuguese (Brazil)" },
  { code: "it", name: "Italian" },
  { code: "nl", name: "Dutch" },
  { code: "ja", name: "Japanese" },
  { code: "hi", name: "Hindi" },
  { code: "ru", name: "Russian" },
  { code: "multi", name: "Several languages" },
] as const;

export const DictationLanguageSchema = z.enum(
  DICTATION_LANGUAGES.map((language) => language.code),
);
export type DictationLanguage = z.output<typeof DictationLanguageSchema>;

/**
 * The microphone picked in Settings. A device's id can change between
 * sessions, so its label is kept too, to find it again by name.
 */
export const DictationMicrophoneSchema = z.object({
  deviceId: z.string(),
  label: z.string(),
});
export type DictationMicrophone = z.output<typeof DictationMicrophoneSchema>;

/**
 * Why a recording didn't come back as text, in the terms the app acts on:
 * whether to ask for a sign-in, keep the recording for a retry, or say what
 * billing refused it for.
 */
export type DictationFailure =
  /** Billing refused it: no plan, or a usage window spent. */
  | { kind: "billing-refused"; refusal: PlanRefusal }
  | { kind: "canceled" }
  | { kind: "connection" }
  /** The API heard no audio in the recording. */
  | { kind: "no-audio" }
  | { kind: "rate-limited" }
  | { kind: "server" }
  /** The API won't take this recording or language: it isn't worth retrying. */
  | { kind: "rejected" }
  | { kind: "signed-out" }
  | { kind: "too-large" }
  /** The API can't read the recording's audio format. */
  | { kind: "unsupported-audio" };

export type DictationResult =
  | { ok: true; text: string }
  | { failure: DictationFailure; ok: false };

/**
 * What a live dictation stream reports while the take is recorded. `open`
 * comes first, with the id the take's audio is fed to; `unavailable` instead
 * when the stream could not open, so the take is uploaded at Stop. `text` is
 * the words so far: an interim one replaces the last interim, a final one
 * settles. `end` comes once, after Stop, saying whether the stream heard the
 * whole take, and why it ended: Stop, a billing limit reached mid-take, or a
 * failure. `lost` when it went away without one.
 */
export type DictationStreamEvent =
  | { failure: DictationFailure; type: "unavailable" }
  | { final: boolean; text: string; type: "text" }
  | { id: string; type: "open" }
  | {
      complete: boolean;
      reason: "failed" | "limit" | "stopped";
      type: "end";
    }
  | { type: "lost" };

/** Where one speech model stands on this computer. */
export type DictationModelStatus =
  | { kind: "absent" }
  | {
      kind: "downloading";
      receivedMb: number;
      /** Bytes a second, once known. */
      speed?: number;
      /** Nothing has arrived for a while. */
      waiting?: true;
    }
  | { kind: "ready" }
  /** `needsMb` is how much more room the disk has to have. */
  | { kind: "stopped"; needsMb: number; reason: "space" }
  | { kind: "stopped"; reason: "interrupted" }
  /** An earlier run of the app left it partly downloaded. */
  | { kind: "stopped"; reason: "unfinished" }
  /** This computer would take too long over a recording with it. */
  | { kind: "unavailable" };

export type DictationModels = Record<SpeechModelId, DictationModelStatus>;

/**
 * The speech model that reads each language on this computer, as Hex
 * recommends them; `auto` is for no language picked. A model writes nonsense
 * for a language it doesn't know, without saying so, so this is the one place
 * that pairs them.
 */
const MODEL_FOR = {
  auto: "multilingual",
  de: "european",
  en: "english",
  es: "european",
  "es-419": "european",
  fr: "european",
  "fr-CA": "european",
  hi: "hindi",
  it: "european",
  ja: "multilingual",
  multi: "multilingual",
  nl: "european",
  pt: "european",
  "pt-BR": "european",
  ru: "european",
} satisfies Record<"auto" | DictationLanguage, SpeechModelId>;

export function dictationModelFor(
  language: DictationLanguage | undefined,
): SpeechModelId {
  return MODEL_FOR[language ?? "auto"];
}

/** What a model's download weighs, as the app writes it. */
export function dictationModelMb(model: SpeechModelId): number {
  return Math.floor(SPEECH_MODELS[model].bytes / 1_000_000);
}

/**
 * Where a recording made now is turned into words: `here`, on this computer,
 * or `account`, by the API. This is the one place that chooses.
 */
export function dictationPlace({
  language,
  models,
  usesAccount = false,
}: {
  language: DictationLanguage | undefined;
  models: DictationModels | undefined;
  /** The person picked the account, and it can be reached. */
  usesAccount?: boolean;
}): "account" | "here" {
  return !usesAccount && models?.[dictationModelFor(language)].kind === "ready"
    ? "here"
    : "account";
}

/**
 * The language a download is offered for: the one picked, or the system's
 * for someone who has neither picked one nor downloaded any model yet. Past that,
 * none picked is Auto-detect.
 */
export function offeredLanguage({
  kept,
  language,
  systemLanguage,
}: {
  language: DictationLanguage | undefined;
} & Pick<DictationHereState, "kept" | "systemLanguage">):
  | DictationLanguage
  | undefined {
  return language ?? (kept.length > 0 ? undefined : systemLanguage);
}

/** The dictation language of a system set to `locale`, where there is one. */
export function dictationLanguageOf(
  locale: string,
): DictationLanguage | undefined {
  const exact = DictationLanguageSchema.safeParse(locale);
  return exact.success
    ? exact.data
    : DictationLanguageSchema.safeParse(locale.split("-")[0]).data;
}

/** What dictation on this computer has to work with, kept current. */
export type DictationHereState = {
  /** The models downloaded here and not removed by the person since, one whose file is gone included. */
  kept: SpeechModelId[];
  models: DictationModels;
  /** What the computer is set to, where dictation has it. */
  systemLanguage: DictationLanguage | undefined;
};

/** What a press of the microphone meets, read by main at the press. */
export type DictationPress = {
  /** The place is the account's by choice: this computer can read the take too. */
  canReadHere?: true;
  /** What is picked in Settings, which the take is read in. */
  language?: DictationLanguage;
  /**
   * There is a download to offer, or one under way or stopped. `isDue` when
   * even someone signed in, who can dictate without it, is to be shown it.
   */
  offer?: { isDue: boolean };
  place: "account" | "here";
};

/** What keeps dictation on this computer from being any good, for which the account is offered. */
export type DictationTrouble = "failed" | "slow";

/**
 * What a take on this computer reports. `words` are the live ones, replaced
 * by the next. `text` comes once, after Stop, and is what lands; `failed`
 * comes instead when the engine could not be got to work.
 */
export type DictationHereEvent =
  | { id: string; type: "open" }
  | { interim: string; settled: string; type: "words" }
  | { text: string; type: "text" }
  | { type: "failed" };
