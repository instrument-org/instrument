import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GETTING_STARTED } from "./content";
import {
  GETTING_STARTED_DEMOS,
  type GettingStartedDemo,
  gettingStartedPagesDir,
  placeDemos,
} from "./demos";

const PAGES_DIR = path.join(import.meta.dirname, "pages");
const DEMOS = Object.keys(GETTING_STARTED_DEMOS) as GettingStartedDemo[];

let projectDir: string;

beforeEach(async () => {
  projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "getting-started-"));
});

afterEach(async () => {
  await fs.rm(projectDir, { force: true, recursive: true });
});

const place = (refresh: boolean) =>
  placeDemos({ demos: DEMOS, pagesDir: PAGES_DIR, projectDir, refresh });
const read = (at: string) => fs.readFile(path.join(projectDir, at), "utf8");
const write = async (at: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(projectDir, at)), { recursive: true });
  await fs.writeFile(path.join(projectDir, at), text);
};
const gymTop = async () =>
  (await fs.readdir(path.join(projectDir, "Browser gym"))).toSorted();

describe("Getting started's demos", () => {
  it("places every demo's steps in the project's folder", async () => {
    await place(false);
    for (const { steps } of Object.values(GETTING_STARTED_DEMOS)) {
      await expect(read(steps)).resolves.not.toBe("");
    }
  });

  it("names in AGENTS.md, under $INSTRUMENT_PROJECT, the steps each demo group placed", async () => {
    await place(false);
    const named = [
      ...GETTING_STARTED.instructions(GETTING_STARTED.groups).matchAll(
        /"\$INSTRUMENT_PROJECT\/([^"]+)"/g,
      ),
    ].map(([, steps = ""]) => steps);
    expect(named).toHaveLength(
      GETTING_STARTED.groups.filter((group) => "demo" in group).length,
    );
    for (const steps of named) {
      await expect(read(steps)).resolves.not.toBe("");
    }
  });

  it("leaves a copy that is already there alone the first time", async () => {
    await write("instrument-tour.html", "the person's edit");
    await write("Browser gym/notes.md", "the person's notes");
    await place(false);
    expect(await read("instrument-tour.html")).toBe("the person's edit");
    expect(await gymTop()).toEqual(["notes.md"]);
    await expect(read(".instrument-tour/INSTRUCTIONS.md")).resolves.not.toBe(
      "",
    );
  });

  it("copies the shipped files over their copies on Make again, keeping what was made there", async () => {
    await place(false);
    await write("instrument-tour.html", "the person's edit");
    await write("Browser gym/index.html", "a chat's edit");
    await write("Browser gym/results.html", "the page a chat made");
    await place(true);
    expect(await read("instrument-tour.html")).toBe(
      await fs.readFile(
        path.join(PAGES_DIR, "instrument-tour/index.html"),
        "utf8",
      ),
    );
    expect(await read("Browser gym/index.html")).not.toBe("a chat's edit");
    expect(await read("Browser gym/results.html")).toBe("the page a chat made");
  });

  it("reads the demos under resources once packaged", () => {
    const resourcesPath = path.join(os.tmpdir(), "Instrument.app", "Resources");
    expect(
      gettingStartedPagesDir({
        isPackaged: true,
        resourcesPath,
        unpackaged: PAGES_DIR,
      }),
    ).toBe(path.join(resourcesPath, PACKAGED_RESOURCES.gettingStartedPages));
    expect(
      gettingStartedPagesDir({
        isPackaged: false,
        resourcesPath,
        unpackaged: PAGES_DIR,
      }),
    ).toBe(PAGES_DIR);
  });
});
