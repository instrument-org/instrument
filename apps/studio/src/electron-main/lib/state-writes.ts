import {
  tallyWrites,
  WRITES_EVERY_MS,
} from "@instrument-org/shared/tally-writes";

import { logger } from "./electron-logger";

const writes = tallyWrites();
let timer: NodeJS.Timeout | undefined;

/**
 * Counts one write of a file the app replaces whole as its own state
 * changes, so the log says which of them heavy writing was of.
 */
export function noteStateWrite(name: string, bytes: number) {
  writes.add(name, bytes);
  timer ??= setInterval(() => {
    const said = writes.take();
    if (said !== undefined) {
      logger.info(`App state: ${said}`);
    }
  }, WRITES_EVERY_MS).unref();
}
