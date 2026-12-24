/**
 * The speech models dictation reads with on this computer, each pinned by
 * its publisher's commit. `apps/studio/src/shared/dictation.ts` says which
 * language each is for.
 */
export const SPEECH_MODELS = {
  english: {
    bytes: 731_357_568,
    file: "parakeet-unified-en-0.6b-Q8_0.gguf",
    /** Where its license is kept, here (`apps/studio/licenses/`) and on the mirror. */
    license: "parakeet",
    /** The mirror's name for it. */
    mirror: "parakeet-unified-en",
    repository: "handy-computer/parakeet-unified-en-0.6b-gguf",
    revision: "843b1b175ace04f5a89d379c79e2518c0d065b25",
    sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
  },
  european: {
    bytes: 739_508_576,
    file: "parakeet-tdt-0.6b-v3-Q8_0.gguf",
    license: "parakeet-v3",
    mirror: "parakeet-tdt-v3",
    repository: "handy-computer/parakeet-tdt-0.6b-v3-gguf",
    revision: "85ac09ea12fc4b1112fa76810059364bc6adc9de",
    sha256: "5859f77944efcd8eafa23a6350731960b2b55b2203df51f319665c807d802cc7",
  },
  hindi: {
    bytes: 850_423_456,
    file: "Qwen3-ASR-0.6B-Q8_0.gguf",
    license: "qwen3-asr",
    mirror: "qwen3-asr",
    repository: "handy-computer/Qwen3-ASR-0.6B-gguf",
    revision: "e4e16599b900eb0cb36e524514756bb92eb092b7",
    sha256: "f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8",
  },
  multilingual: {
    bytes: 886_381_824,
    file: "whisper-large-v3-turbo-Q8_0.gguf",
    license: "whisper",
    mirror: "whisper-large-v3-turbo",
    repository: "handy-computer/whisper-large-v3-turbo-gguf",
    revision: "d222c9f621c1128299248f2ded4d8a1820519780",
    sha256: "d5e65f2b0828802ae2c231673d31982cebe3a778c95d9494a9f3efee6bd17448",
  },
} as const;

export type SpeechModelId = keyof typeof SPEECH_MODELS;

// `as`: Object.keys gives plain strings.
export const SPEECH_MODEL_IDS = Object.keys(SPEECH_MODELS) as SpeechModelId[];
