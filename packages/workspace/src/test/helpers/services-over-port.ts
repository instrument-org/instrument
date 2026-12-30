import { onTestFinished } from "vitest";

import { type FromMain } from "../../lib/workspace-host/main-contract/from-main";
import { type HostServices } from "../../lib/workspace-host/protocol";
import { servicesThroughMain } from "./services-through-main";
import { standInMain } from "./stand-in-main";

/** What main has, as the host is told it, where a test does not say otherwise. */
const EVERY_CAPABILITY: FromMain["start"] = {
  canAnswerTabAsks: true,
  hasCamera: true,
  hasPersonHistory: true,
  hasWindow: true,
};

/**
 * What the host has of a main that answers with `given` (`standInMain`):
 * served as main's services over a node MessageChannel
 * (`servicesThroughMain`), closed when the test ends, and read back as the
 * host reads it.
 */
export function servicesOverPort(
  given: Partial<HostServices>,
  start: Partial<FromMain["start"]> = {},
): HostServices {
  let isOver = false;
  const { close, host } = servicesThroughMain(standInMain(given), {
    // A batch of notices that fails to post fails the test. One the test saw
    // applied may still wait for main's answer as the channel closes.
    failed: (error) => {
      if (!isOver) {
        throw error;
      }
    },
    start: { ...EVERY_CAPABILITY, ...start },
  });
  onTestFinished(() => {
    isOver = true;
    close();
  });
  return host;
}
