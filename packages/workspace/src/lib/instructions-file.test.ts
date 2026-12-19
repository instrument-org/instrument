import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createInstructionsFile } from "./instructions-file";

let folder: string;

beforeEach(async () => {
  folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "instructions-"));
});

afterEach(async () => {
  await fs.promises.rm(folder, { force: true, recursive: true });
});

describe("createInstructionsFile", () => {
  it("makes an empty AGENTS.md where the folder has no instructions", async () => {
    const file = await createInstructionsFile(folder);
    expect(file).toBe(path.join(folder, "AGENTS.md"));
    expect(await fs.promises.readFile(file, "utf8")).toBe("");
  });

  it.each(["AGENTS.md", "CLAUDE.md"])(
    "answers the %s already there and leaves it as it is",
    async (name) => {
      const existing = path.join(folder, name);
      await fs.promises.writeFile(existing, "Sign emails Sam.\n");
      expect(await createInstructionsFile(folder)).toBe(existing);
      expect(await fs.promises.readFile(existing, "utf8")).toBe(
        "Sign emails Sam.\n",
      );
      expect(await fs.promises.readdir(folder)).toEqual([name]);
    },
  );
});
