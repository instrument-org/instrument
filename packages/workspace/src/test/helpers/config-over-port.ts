import { MessageChannel } from "node:worker_threads";
import { onTestFinished } from "vitest";

import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import {
  configFromMain,
  type ConfigFromMain,
  mainLinkOver,
  serveConfigAsMain,
} from "../../lib/workspace-host/main-contract";
import { type FromMain } from "../../lib/workspace-host/main-contract/from-main";
import {
  type MainState,
  mainStateOf,
} from "../../lib/workspace-host/main-state";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";
import { createSnapshot } from "../../lib/snapshot";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { type WorkspaceConfig } from "../../types";

/** What main has, as the host is told it, where a test does not say otherwise. */
const EVERY_CAPABILITY: FromMain["start"] = {
  canAnswerTabAsks: true,
  hasCamera: true,
  hasPersonHistory: true,
  hasWindow: true,
};

/**
 * `config` as the host has it from main: served by `serveConfigAsMain` over
 * a node MessageChannel, closed when the test ends, and read back through
 * `configFromMain`. `config` needs only the members the test reaches, and
 * `captureException`, which main's side of the notice lane reports to; apps
 * are kept in memory and the browser is the test setup's where the test
 * gives none.
 */
export function configOverPort(
  config: Partial<WorkspaceConfig> & Pick<WorkspaceConfig, "captureException">,
  start: Partial<FromMain["start"]> = {},
): ConfigFromMain {
  // Only the members a test reaches are given.
  const served = {
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    ...config,
  } as WorkspaceConfig;
  const channel = new MessageChannel();
  onTestFinished(() => {
    channel.port1.close();
    channel.port2.close();
  });
  serveOnPort(
    serveConfigAsMain(served),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(served));
  return configFromMain({
    // A batch of notices that fails to post fails the test.
    main: mainLinkOver(client, (error) => {
      throw error;
    }),
    start: { ...EVERY_CAPABILITY, ...start },
    state,
  });
}
