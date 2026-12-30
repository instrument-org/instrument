import path from "node:path";

import {
  homeDataLayout,
  workspaceLayout,
} from "../../src/lib/workspace-layout";
import {
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../../src/schemas/paths";
import { type WorkspacePlaces } from "../../src/lib/workspace-places";
import { newDeviceId } from "../../src/lib/records/device-id";

/** The places of a workspace in `rootDir`, for a script that starts none. */
export function createStubPlaces({
  overrides,
  tasksDir,
  rootDir = path.dirname(tasksDir),
}: {
  // For the parts a script actually exercises. The defaults below point at
  // paths that need only be well-formed, not real.
  overrides?: Partial<WorkspacePlaces>;
  rootDir?: string;
  tasksDir: string;
}): WorkspacePlaces {
  const absoluteRootDir = path.resolve(rootDir);
  const absoluteTasksDir = path.resolve(tasksDir);
  const layout = workspaceLayout(absoluteRootDir);

  return {
    appVersion: "0.0.0-test",
    deviceId: newDeviceId(),
    nodeExecEnv: {},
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
    uvBinPath: AbsolutePathSchema.parse("/usr/bin/uv"),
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
