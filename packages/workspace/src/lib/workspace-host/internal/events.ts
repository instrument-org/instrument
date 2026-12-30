import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { followAgent } from "../../follow-agent";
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
   * What the workspace tells the app (`followAgent`): how it stands, whole
   * as the stream opens and at each change, and what happens, in order.
   */
  agent: base.handler(({ context, signal }) =>
    followAgent(context.services.workspace, signal),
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
};
