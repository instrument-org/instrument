// land: every landing. It reads the skills' own files as text, which `vitest
// related` cannot trace to the change that breaks it, so `land-checks.sh tests`
// always runs it.
// turn end, regenerating: packages/workspace/system-skills/*/SKILL.md, registry, registry/skills/*/SKILL.md, packages/directory/services/**, packages/workspace/src/model-text/commands/**, packages/workspace/src/lib/{product-guide-capabilities,create-bash-env,skill-names}.ts, packages/workspace/src/lib/{capabilities,mac-apps,permissions}/**
import path from "node:path";
import { expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { capabilitiesGuide } from "./product-guide-capabilities";
import { BUNDLED_SOURCE_IDS, findSkills, getSkillSources } from "./skills";

const PACKAGE_DIR = path.resolve(import.meta.dirname, "../..");
const SYSTEM_SKILLS_DIR = path.join(PACKAGE_DIR, "system-skills");

it("carries what Instrument can do as the app has it, so a new app, command or skill reaches the guide with the change that adds it", async () => {
  // The skills the app ships: this package's and the registry's it bundles.
  const sources = getSkillSources({
    registryDir: AbsolutePathSchema.parse(
      path.resolve(PACKAGE_DIR, "../../registry"),
    ),
    rootDir: WorkspaceDirSchema.parse(PACKAGE_DIR),
    systemSkillsDir: AbsolutePathSchema.parse(SYSTEM_SKILLS_DIR),
  }).filter((source) => BUNDLED_SOURCE_IDS.has(source.id));
  const skills = (await findSkills(sources)).filter(
    (skill) => skill.modelInvocable,
  );
  await expect(
    `${capabilitiesGuide({
      generatedBy:
        "packages/workspace/src/lib/product-guide-capabilities.test.ts",
      skills,
    })}\n`,
  ).toMatchFileSnapshot(
    path.join(SYSTEM_SKILLS_DIR, "instrument-guide", "capabilities.md"),
  );
});
