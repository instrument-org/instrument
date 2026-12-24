import { mirrorUrl } from "./pinned-download";

/**
 * The pinned speech model dictation reads English with, from
 * https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf
 */
export const SPEECH_MODEL = {
  bytes: 731_357_568,
  file: "parakeet-unified-en-0.6b-Q8_0.gguf",
  /** The publisher's commit, which is the version on the mirror. */
  revision: "843b1b175ace04f5a89d379c79e2518c0d065b25",
  sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
};

/** Where the mirror keeps `file` of the pinned model: its own, or its license. */
export function speechModelMirrorUrl(file: string): string {
  return mirrorUrl("parakeet-unified-en", SPEECH_MODEL.revision, file);
}

export function speechModelDownloadUrls(): string[] {
  const { file, revision } = SPEECH_MODEL;
  return [
    speechModelMirrorUrl(file),
    `https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/${revision}/${file}`,
  ];
}
