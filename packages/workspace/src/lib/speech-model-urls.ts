import { mirrorUrl } from "./pinned-download";
import { SPEECH_MODELS, type SpeechModelId } from "./speech-model";

/** Where the mirror keeps `file` of a pinned model: its own, or its license. */
export function speechModelMirrorUrl(id: SpeechModelId, file: string): string {
  const { mirror, revision } = SPEECH_MODELS[id];
  return mirrorUrl(mirror, revision, file);
}

/** Instrument's mirror, then the publisher. */
export function speechModelDownloadUrls(id: SpeechModelId): string[] {
  const { file, repository, revision } = SPEECH_MODELS[id];
  return [
    speechModelMirrorUrl(id, file),
    `https://huggingface.co/${repository}/resolve/${revision}/${file}`,
  ];
}
