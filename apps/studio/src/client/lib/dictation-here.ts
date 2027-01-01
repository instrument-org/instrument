import { rpcClient } from "@/client/rpc/client";
import { type DictationLanguage } from "@/shared/dictation";
import { safe } from "@orpc/client";

/** A take being turned into words on this computer. */
export type TakeHere = {
  /** Throws it away. */
  cancel: () => void;
  /** Stop: its words, or nothing when they can't be had. */
  finish: () => Promise<string | undefined>;
  /** Whether any words have been shown while it was recorded. */
  hasWords: () => boolean;
  hear: (samples: Float32Array<ArrayBuffer>) => void;
  heard: HeardHere;
};

/** Everything a take has heard, for another try. */
export type HeardHere = {
  /** What it is read in; absent, the model listens for the language itself. */
  language: DictationLanguage | undefined;
  samples: Float32Array<ArrayBuffer>[];
};

/**
 * Begins a take in `language` on this computer, which starts the speech engine if it isn't
 * running. Audio can be given at once: what comes before the engine is ready
 * waits for it.
 */
export function takeHere(
  language: DictationLanguage | undefined,
  onWords: (words: { interim: string; settled: string }) => void,
): TakeHere {
  const abort = new AbortController();
  const samples: Float32Array<ArrayBuffer>[] = [];
  let hasWords = false;
  let opened: (id: string | undefined) => void = () => undefined;
  const id = new Promise<string | undefined>((resolve) => {
    opened = resolve;
  });
  const text = (async () => {
    try {
      const events = await rpcClient.dictation.here.listen.call(
        { language },
        { signal: abort.signal },
      );
      for await (const event of events) {
        switch (event.type) {
          case "failed": {
            return undefined;
          }
          case "open": {
            opened(event.id);
            break;
          }
          case "text": {
            return event.text;
          }
          case "words": {
            // The engine's first says only that it is listening.
            hasWords ||= event.settled !== "" || event.interim !== "";
            onWords(event);
            break;
          }
        }
      }
    } catch {
      // Canceled, or the app's own link went away.
    } finally {
      opened(undefined);
    }
    return undefined;
  })();
  // Each step waits for the one before, so the audio arrives in order.
  let sending: Promise<unknown> = id;
  const send = (step: (id: string) => Promise<unknown>) => {
    sending = sending
      .then(() => id)
      .then((take) => (take === undefined ? undefined : step(take)));
  };
  return {
    cancel: () => {
      abort.abort();
    },
    finish: () => {
      send((take) => safe(rpcClient.dictation.here.finish.call({ id: take })));
      return text;
    },
    hasWords: () => hasWords,
    hear: (heard) => {
      samples.push(heard);
      send((take) =>
        safe(
          rpcClient.dictation.here.feed.call({
            id: take,
            samples: new Blob([heard]),
          }),
        ),
      );
    },
    heard: { language, samples },
  };
}
