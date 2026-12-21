import fs from "node:fs/promises";

/**
 * The largest file main reads into memory whole for a window, the agent's own
 * limit (`SANDBOX_MAX_BYTES`). Past about 512 MB its text would not fit in a
 * string, and a single allocation near 2 GB ends the app.
 */
export const MAX_WHOLE_READ_BYTES = 256 * 1024 * 1024;

/** Whether a file is past {@link MAX_WHOLE_READ_BYTES}, asked before reading it. */
export async function isTooLargeToReadWhole(file: string): Promise<boolean> {
  const stats = await fs.stat(file).catch(() => undefined);
  return stats !== undefined && stats.size > MAX_WHOLE_READ_BYTES;
}
