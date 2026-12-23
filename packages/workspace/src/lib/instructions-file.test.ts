import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";

import { icloudPlaceholder } from "../test/helpers/icloud-placeholder";
import {
  createInstructionsFile,
  readInstructionsFile,
} from "./instructions-file";
import { placeholderOf } from "./workspace-files";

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

  it("makes nothing over an AGENTS.md a cloud service keeps by name only", async () => {
    const kept = path.join(folder, "AGENTS.md");
    await fs.promises.writeFile(
      placeholderOf(kept),
      icloudPlaceholder("AGENTS.md", 40),
    );
    expect(await createInstructionsFile(folder)).toBe(kept);
    expect(await fs.promises.readdir(folder)).toEqual([".AGENTS.md.icloud"]);
  });
});

// The app reads the file outside every sandbox, and a chat can leave a link.
describe.skipIf(process.platform === "win32")("readInstructionsFile", () => {
  it("passes over an AGENTS.md linked out of the folder", async () => {
    const outside = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), "outside-"),
    );
    onTestFinished(() =>
      fs.promises.rm(outside, { force: true, recursive: true }),
    );
    const theirs = path.join(outside, "notes.md");
    await fs.promises.writeFile(theirs, "Closed to chats.\n");
    await fs.promises.symlink(theirs, path.join(folder, "AGENTS.md"));
    expect(await readInstructionsFile(folder)).toBeUndefined();

    const own = path.join(folder, "CLAUDE.md");
    await fs.promises.writeFile(own, "Sign emails Sam.\n");
    expect(await readInstructionsFile(folder)).toEqual({
      file: own,
      text: "Sign emails Sam.\n",
    });
  });

  it("reads an AGENTS.md linked to a file in the folder, itself reached by a link", async () => {
    await fs.promises.writeFile(
      path.join(folder, "CLAUDE.md"),
      "Sign emails Sam.\n",
    );
    await fs.promises.symlink("CLAUDE.md", path.join(folder, "AGENTS.md"));
    const link = `${folder}-link`;
    await fs.promises.symlink(folder, link);
    onTestFinished(() => fs.promises.rm(link, { force: true }));
    expect(await readInstructionsFile(link)).toEqual({
      file: path.join(link, "AGENTS.md"),
      text: "Sign emails Sam.\n",
    });
  });
});
