import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { type WorkspaceRPCContext } from "../base";
import { skill } from "./skill";

it("lists a skill's description without its Markdown marks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "skill-list-"));
  onTestFinished(() => fs.rm(root, { force: true, recursive: true }));
  const folder = path.join(root, "Skills", "plan-meals");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, "SKILL.md"),
    "---\nname: plan-meals\ndescription: Plan **a week** of meals from `pantry_list.md`.\n---\n\nPlan.\n",
  );
  const dir = (name: string) => AbsolutePathSchema.parse(path.join(root, name));
  const skills = await call(skill.list, undefined, {
    // Only the folders skills are read from.
    context: {
      workspaceConfig: {
        registryDir: dir("registry"),
        rootDir: AbsolutePathSchema.parse(root),
        systemSkillsDir: dir("system"),
      },
    } as unknown as WorkspaceRPCContext,
  });
  expect(skills.find(({ name }) => name === "plan-meals")?.description).toBe(
    "Plan a week of meals from pantry_list.md.",
  );
});
