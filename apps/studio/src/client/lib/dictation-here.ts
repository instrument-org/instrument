import { rpcClient } from "@/client/rpc/client";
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
  /** Everything it has heard, for another try. */
  samples: Float32Array<ArrayBuffer>[];
};

/**
 * Begins a take on this computer, which starts the speech engine if it isn't
 * running. Audio can be given at once: what comes before the engine is ready
 * waits for it.
 */
export function takeHere(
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
      const events = await rpcClient.dictation.here.listen.call(undefined, {
        signal: abort.signal,
      });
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
            hasWords = true;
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
    samples,
  };
}
