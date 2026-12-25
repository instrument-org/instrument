import { type SpeechModelId } from "@instrument-org/workspace/speech-model";
import { describe, expect, it } from "vitest";

import {
  dictationLanguageOf,
  type DictationModels,
  dictationPlace,
  offeredLanguage,
} from "./dictation";

const NONE: DictationModels = {
  english: { kind: "absent" },
  european: { kind: "absent" },
  hindi: { kind: "absent" },
  multilingual: { kind: "absent" },
};
const ENGLISH: DictationModels = { ...NONE, english: { kind: "ready" } };

describe("offeredLanguage", () => {
  it("is the computer's until a language is picked or a model is here", () => {
    const systemLanguage = "de";
    const offered = (kept: SpeechModelId[], language?: "ja") =>
      offeredLanguage({ kept, language, systemLanguage });
    expect(offered([])).toBe("de");
    expect(offered([], "ja")).toBe("ja");
    // Past the first download, nothing picked is Auto-detect.
    expect(offered(["english"])).toBeUndefined();
  });
});

it("never gives a recording to a model that doesn't know its language", () => {
  const place = (language?: "en" | "fr") =>
    dictationPlace({ language, models: ENGLISH });
  expect(place("en")).toBe("here");
  expect(place("fr")).toBe("account");
  expect(place()).toBe("account");
});

it("finds the language of a system's locale, with its region where that is a choice", () => {
  expect(
    ["en-US", "fr-CA", "es-MX", "pt-BR", "ko-KR"].map(dictationLanguageOf),
  ).toEqual(["en", "fr-CA", "es", "pt-BR", undefined]);
});
