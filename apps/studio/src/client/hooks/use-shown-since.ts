import { useState } from "react";

/**
 * When what calls it came on screen: the version to read a file at
 * (`getComputerFileUrl`) where nothing says when the file was last written.
 * The address stays the same while the file is on screen, so it loads once,
 * and what is shown later reads the file as it is then.
 */
export function useShownSince(): number {
  const [since] = useState(() => Date.now());
  return since;
}
