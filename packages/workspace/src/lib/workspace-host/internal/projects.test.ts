import fs from "node:fs/promises";
import { expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { createMockServices } from "../../../test/helpers/mock-services";

function host() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal;
}

it("makes, changes and reads a project for main with what crosses a port", async () => {
  const { chats, projects } = host();
  const made = await projects.createProject({ name: "Garden" });

  await projects.updateProject({
    change: { instructions: "Water on Sundays.", retired: false },
    projectId: made.id,
  });

  const details = await projects.projectDetails({ projectId: made.id });
  expect(details).toMatchObject({ id: made.id, name: "Garden" });
  expect(await fs.readFile(details?.instructionsPath ?? "", "utf8")).toContain(
    "Water on Sundays.",
  );
  expect((await chats.listProjects()).map((project) => project.name)).toContain(
    "Garden",
  );
  expect(
    await projects.projectDetails({ projectId: "prj_none" }),
  ).toBeUndefined();
});
