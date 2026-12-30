import { type CopierOptions, runCopier } from "./copier";
import { type CopierConnection } from "./copier-client";
import { channelPair, type CopierStart } from "./copier-protocol";

/**
 * Runs the copier in this process over a channel in memory, for tests that
 * start a workspace as the app does with no copier program to spawn.
 */
export function copierInThisProcess(
  start: CopierStart,
  options: CopierOptions = {},
): CopierConnection {
  const pair = channelPair();
  const copier = runCopier(start, pair.copier, options);
  const exited = new Set<() => void>();
  return {
    ...pair.main,
    kill: () => {
      copier.close();
      pair.main.close();
      for (const listener of exited) {
        listener();
      }
      exited.clear();
    },
    onExit: (listener) => {
      exited.add(listener);
    },
  };
}
