import { type ReachedPath } from "../../lib/workspace-fs-layout";

/**
 * A path a test hands code that acts only on one `reachedPath` answered,
 * where the test made the path itself and no chat's rules are in play.
 */
export function reachedForTest(path: string): ReachedPath {
  // The brand is the app's promise that the rules were asked; a test's own
  // temp file needs no asking.
  return path as ReachedPath;
}
