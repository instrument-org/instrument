import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { createMockServices } from "../../test/helpers/mock-services";
import { usePlaces } from "../../test/helpers/use-places";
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
  usePlaces({
    registryDir: dir("registry"),
    rootDir: WorkspaceDirSchema.parse(root),
    systemSkillsDir: dir("system"),
  });
  const skills = await call(skill.list, undefined, {
    context: { hasStarted: true, services: createMockServices({}) },
  });
  expect(skills.find(({ name }) => name === "plan-meals")?.description).toBe(
    "Plan a week of meals from pantry_list.md.",
  );
});
