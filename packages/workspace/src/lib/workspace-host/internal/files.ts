import { type } from "@orpc/server";
import { withResolvers } from "radashi";

import { base } from "../../../rpc/base";
import { type AbsolutePath } from "../../../schemas/paths";
import { withOwnWatchesClosed } from "../../trash-folder";

/** What main asks before it changes files and folders for the person. */
export const files = {
  /**
   * Keeps the host's watches in a folder closed while main moves or deletes
   * it (`withOwnWatchesClosed`): answers once they are, and lets them open
   * again when main ends the call.
   */
  keepWatchesClosed: base
    .input(type<{ folder: AbsolutePath }>())
    .handler(async function* ({ input, signal }) {
      const closed = withResolvers<void>();
      const over = withResolvers<void>();
      const held = withOwnWatchesClosed(input.folder, async () => {
        closed.resolve();
        await over.promise;
      });
      const end = () => {
        over.resolve();
      };
      signal?.addEventListener("abort", end, { once: true });
      if (signal?.aborted) {
        end();
      }
      try {
        await closed.promise;
        yield true;
        await over.promise;
      } finally {
        end();
        await held;
      }
    }),
};
