import { call } from "@orpc/server";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { getWorkspaceConfig } from "../../lib/workspace-config";
import { WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type WorkspaceRPCContext } from "../base";
import { instructions } from "./instructions";

const dir = withTempDir("instructions-route");

/** The context of a call served for the workspace at `rootDir`. */
function servedFor(rootDir: string): { context: WorkspaceRPCContext } {
  return {
    context: {
      workspaceConfig: {
        ...getWorkspaceConfig(),
        rootDir: WorkspaceDirSchema.parse(rootDir),
      },
      // These routes never read the workspace.
      workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    },
  };
}

describe("instructions", () => {
  it("finds and makes the instructions file of the workspace the call is served for", async () => {
    const rootDir = path.join(dir.path, "served");
    fs.mkdirSync(rootDir);
    const served = servedFor(rootDir);

    await expect(call(instructions.file, undefined, served)).resolves.toEqual({
      path: null,
    });
    const { path: made } = await call(instructions.create, undefined, served);

    expect(made).toBe(path.join(rootDir, "AGENTS.md"));
    await expect(call(instructions.file, undefined, served)).resolves.toEqual({
      path: made,
    });
  });
});
