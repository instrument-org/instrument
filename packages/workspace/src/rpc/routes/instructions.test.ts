import { call } from "@orpc/server";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { getWorkspaceConfig } from "../../lib/workspace-config";
import { WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceRPCContext } from "../base";
import { instructions } from "./instructions";
import { createMockServices } from "../../test/helpers/mock-services";

const dir = withTempDir("instructions-route");

function createContext(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices(),
    workspaceConfig: getWorkspaceConfig(),
    // These routes never read the workspace.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

describe("instructions", () => {
  it("finds and makes the workspace's instructions file", async () => {
    const rootDir = path.join(dir.path, "workspace");
    fs.mkdirSync(rootDir);
    usePlaces({ rootDir: WorkspaceDirSchema.parse(rootDir) });
    const context = { context: createContext() };

    await expect(call(instructions.file, undefined, context)).resolves.toEqual({
      path: null,
    });
    const { path: made } = await call(instructions.create, undefined, context);

    expect(made).toBe(path.join(rootDir, "AGENTS.md"));
    await expect(call(instructions.file, undefined, context)).resolves.toEqual({
      path: made,
    });
  });
});
