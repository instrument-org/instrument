import type { BrowserCommand } from "vitest/node";

/** Longer than any file's frame has taken to reach Playwright on a loaded machine, and short of the test timeout. */
const WAIT_MS = 10_000;

/**
 * Waits until Playwright knows the frame a test file runs in, called by
 * `setup-browser.ts` before each file's tests. Registered in `vitest.config.ts`.
 *
 * Every `userEvent` command takes the first frame Playwright knows by the
 * name `vitest-iframe`, and gives up after one second when there is none.
 * Playwright learns of a frame coming and going from events this process
 * handles, and on a loaded machine they can come late: a file's first click
 * or hover found no frame (`Cannot find "vitest-iframe" on the page`) or the
 * last file's, gone by then (`Frame was detached`), though nothing in the
 * test was wrong.
 */
export const waitForTestFrame: BrowserCommand<[], void> = async (context) => {
  const { testPath } = context;
  if (context.provider.name !== "playwright" || testPath === undefined) {
    return;
  }
  const ours = `iframeId=${encodeURIComponent(testPath)}`;
  const isOurs = () => {
    const frame = context.page.frame("vitest-iframe");
    return frame !== null && !frame.isDetached() && frame.url().endsWith(ours);
  };
  const deadline = Date.now() + WAIT_MS;
  while (!isOurs()) {
    if (Date.now() > deadline) {
      throw new Error(
        `Playwright never saw the test's frame in ${WAIT_MS.toString()} ms.`,
      );
    }
    await new Promise((resolve) => {
      // oxlint-disable-next-line studio/no-real-wait -- a Playwright command polls the page from Node, where neither vi.waitFor nor fake timers reach
      setTimeout(resolve, 20);
    });
  }
};
