import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  chatSettles,
  taskAskOpens,
  turnEnds,
  turnEndsElsewhere,
} from "../../host-events";
import { type RecordChange, recordChanges } from "../../record-changes";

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
   * every kind, with changes to a running turn's memory alone where `live`.
   */
  recordChanges: base
    .input(type<{ kinds?: RecordChange[]; live: boolean }>())
    .handler(({ input: { kinds, live }, signal }) =>
      recordChanges(signal, {
        ...(kinds === undefined
          ? {}
          : { keep: (change) => kinds.includes(change.kind) }),
        live,
      }),
    ),
  /** Each permission card a chat's task put up while the chat works (`taskAskOpens`). */
  taskAskOpens: base.handler(({ signal }) => taskAskOpens({ signal })),
  /** Each session whose turn ended, with whose stop ended it (`turnEnds`). */
  turnEnds: base.handler(({ signal }) => turnEnds(signal)),
  /** Each turn this computer asked another to run that ended there (`turnEndsElsewhere`). */
  turnEndsElsewhere: base.handler(({ signal }) => turnEndsElsewhere(signal)),
};
