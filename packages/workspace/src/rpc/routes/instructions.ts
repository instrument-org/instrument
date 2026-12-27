import { z } from "zod";

import {
  createInstructionsFile,
  instructionsFileIn,
} from "../../lib/instructions-file";
import { base } from "../base";
import { workspacePlaces } from "../../lib/workspace-places";

/**
 * The workspace's instructions file, the one every chat follows: its
 * `AGENTS.md`, or its `CLAUDE.md` where it has none, by its path; null
 * where it has neither.
 */
const fileRoute = base
  .output(z.object({ path: z.string().nullable() }))
  .handler(async () => ({
    path: (await instructionsFileIn(workspacePlaces().rootDir)) ?? null,
  }));

/**
 * The workspace's instructions file, made as an empty `AGENTS.md` where it
 * has none, so the person can open it and write them.
 */
const createRoute = base
  .output(z.object({ path: z.string() }))
  .handler(async () => ({
    path: await createInstructionsFile(workspacePlaces().rootDir),
  }));

export const instructions = { create: createRoute, file: fileRoute };
