import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  chatSettles,
  taskAskOpens,
  turnEnds,
  turnEndsElsewhere,
} from "../../host-events";
import { type RecordChange, recordChanges } from "../../record-changes";

/**
 * `items` as they come, each followed by a wait of `ms` before the next is
 * taken, so what arrives in the meantime is taken as one item where the
 * source joins items (`recordChanges` does); ends with `items` or once
 * `signal` aborts.
 */
async function* spacedBy<T>(
  items: AsyncIterable<T>,
  ms: number,
  signal: AbortSignal | undefined,
): AsyncGenerator<T, void> {
  for await (const item of items) {
    yield item;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", done);
        resolve();
      }, ms);
      signal?.addEventListener("abort", done, { once: true });
    });
  }
}

/** What main reacts to in the workspace, as streams of events. */
export const events = {
  /**
   * Each chat that came to rest (`chatSettles`); `maxBuffered` is how many a
   * listener still busy with one keeps after it.
   */
  chatSettles: base
    .input(type<{ maxBuffered?: number } | undefined>())
    .handler(({ input, signal }) =>
      chatSettles({
        ...(input?.maxBuffered === undefined
          ? {}
          : { maxBuffered: input.maxBuffered }),
        signal,
      }),
    ),
  /**
   * Batches of record changes (`recordChanges`), of the `kinds` named or of
   * every kind, with changes to a running turn's memory alone where `live`;
   * with `everyMs`, a batch at most that often, each holding every change
   * since the last, so a reader that needs only to know changes are coming
   * is told a few times a second however many chats stream.
   */
  recordChanges: base
    .input(type<{ everyMs?: number; kinds?: RecordChange[]; live: boolean }>())
    .handler(({ input: { everyMs, kinds, live }, signal }) => {
      const changes = recordChanges(signal, {
        ...(kinds === undefined
          ? {}
          : { keep: (change) => kinds.includes(change.kind) }),
        live,
      });
      return everyMs === undefined
        ? changes
        : spacedBy(changes, everyMs, signal);
    }),
  /** Each permission card a chat's task put up while the chat works (`taskAskOpens`). */
  taskAskOpens: base.handler(({ signal }) => taskAskOpens({ signal })),
  /** Each session whose turn ended, with whose stop ended it (`turnEnds`). */
  turnEnds: base.handler(({ signal }) => turnEnds(signal)),
  /** Each turn this computer asked another to run that ended there (`turnEndsElsewhere`). */
  turnEndsElsewhere: base.handler(({ signal }) => turnEndsElsewhere(signal)),
};
