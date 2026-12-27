import { noopModelCache } from "@instrument-org/ai-gateway";
import path from "node:path";

import { createMemoryAppsConfig } from "../../src/lib/apps/memory-config";
import {
  homeDataLayout,
  workspaceLayout,
} from "../../src/lib/workspace-layout";
import {
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../../src/schemas/paths";
import { unavailableWebSearchClient } from "../../src/schemas/web-search";
import { createStubBrowserConfig } from "../../src/test/helpers/stub-browser-config";
import { PERSON_ALLOWS } from "../../src/test/helpers/person-allows";
import { type WorkspaceConfig } from "../../src/types";
import { newDeviceId } from "../../src/lib/records/device-id";

export function createStubWorkspaceConfig({
  overrides,
  tasksDir,
  rootDir = path.dirname(tasksDir),
}: {
  // For the parts a script actually exercises. The defaults below point at
  // paths that need only be well-formed, not real.
  overrides?: Partial<WorkspaceConfig>;
  rootDir?: string;
  tasksDir: string;
}): WorkspaceConfig {
  const absoluteRootDir = path.resolve(rootDir);
  const absoluteTasksDir = path.resolve(tasksDir);
  const layout = workspaceLayout(absoluteRootDir);

  return {
    apps: createMemoryAppsConfig(),
    appVersion: "0.0.0-test",
    browser: createStubBrowserConfig(),
    captureException: () => {
      return;
    },
    deviceId: newDeviceId(),
    getAIProviderConfigs: () => [],
    // On for the dev harnesses, which exist to exercise the real thing. The
    // app ships with it off until the macOS permission prompt is handled.
    modelCache: noopModelCache,
    nodeExecEnv: {},
    ...PERSON_ALLOWS,
    pnpmBinPath: AbsolutePathSchema.parse("/usr/bin/pnpm"),
    registryDir: WorkspaceDirSchema.parse(
      path.join(absoluteRootDir, "registry"),
    ),
    rootDir: WorkspaceDirSchema.parse(absoluteRootDir),
    runtimeDir: AbsolutePathSchema.parse(path.join(absoluteRootDir, "runtime")),
    systemSkillsDir: AbsolutePathSchema.parse(
      path.join(absoluteRootDir, "system-skills"),
    ),
    chatsDir: AbsolutePathSchema.parse(layout.chatsDir),
    legacyTasksDir: WorkspaceDirSchema.parse(absoluteTasksDir),
    trashItem: () => Promise.resolve(),
    uvBinPath: AbsolutePathSchema.parse("/usr/bin/uv"),
    webSearch: unavailableWebSearchClient,
    // In a home folder's data folder, apart from the machine folder, where a
    // launch settles them.
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(
        homeDataLayout(path.join(absoluteRootDir, "home")).workDir,
        "workspace",
      ),
    ),
    userDataDir: AbsolutePathSchema.parse(
      path.join(absoluteRootDir, "machine"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(absoluteRootDir, "machine"),
    ),
    ...overrides,
  };
}
