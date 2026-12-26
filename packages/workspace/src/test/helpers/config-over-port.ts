import { onTestFinished } from "vitest";

import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { type configFromMain } from "../../lib/workspace-host/main-contract";
import { type FromMain } from "../../lib/workspace-host/main-contract/from-main";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { type WorkspaceConfig } from "../../types";
import { configThroughMain } from "./config-through-main";

/** What main has, as the host is told it, where a test does not say otherwise. */
const EVERY_CAPABILITY: FromMain["start"] = {
  canAnswerTabAsks: true,
  hasCamera: true,
  hasPersonHistory: true,
  hasWindow: true,
};

/**
 * `config` as the host has it from main: served as main's services over a
 * node MessageChannel (`configThroughMain`), closed when the test ends, and
 * read back through `configFromMain`. `config` needs only the members the test reaches, and
 * `captureException`, which main's side of the notice lane reports to; apps
 * are kept in memory and the browser is the test setup's where the test
 * gives none.
 */
export function configOverPort(
  config: Partial<WorkspaceConfig> & Pick<WorkspaceConfig, "captureException">,
  start: Partial<FromMain["start"]> = {},
): ReturnType<typeof configFromMain> {
  // Only the members a test reaches are given.
  const served = {
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    ...config,
  } as WorkspaceConfig;
  let isOver = false;
  const { close, config: fromMain } = configThroughMain(served, {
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
  return fromMain;
}
