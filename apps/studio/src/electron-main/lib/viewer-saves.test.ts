import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  contentHash,
  restoreViewerVersion,
  saveViewerFile,
  ViewerSaveRefusal,
} from "./viewer-saves";

let root: string;
let file: string;
let versions: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "viewer-saves-"));
  file = path.join(root, "art", "Lantern.px");
  versions = path.join(root, "versions");
  await fs.mkdir(path.dirname(file));
  await fs.mkdir(versions);
  await fs.writeFile(file, "one");
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const hashOf = (text: string) => contentHash(bytes(text));

/** The versions kept of every file, by folder, each copy with what it holds. */
async function kept() {
  const out: Record<string, string> = {};
  for (const folder of await fs.readdir(versions)) {
    for (const name of await fs.readdir(path.join(versions, folder))) {
      out[`${folder.replace(/ [0-9a-f]{8}$/, " <id>")}/${name}`] =
        await fs.readFile(path.join(versions, folder, name), "utf8");
    }
  }
  return out;
}

async function refusal(work: Promise<unknown>) {
  const error: unknown = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  return error instanceof ViewerSaveRefusal ? error.reason : error;
}

describe("saveViewerFile", () => {
  it("writes the save and keeps what it replaced, once per contents", async () => {
    const first = await saveViewerFile({
      base: hashOf("one"),
      bytes: bytes("two"),
      file,
      versions,
    });
    expect(first.hash).toBe(hashOf("two"));
    expect(await fs.readFile(file, "utf8")).toBe("two");
    await saveViewerFile({
      base: hashOf("two"),
      bytes: bytes("three"),
      file,
      versions,
    });
    // Saved again with what is already there: nothing new to keep.
    await saveViewerFile({
      base: hashOf("three"),
      bytes: bytes("three"),
      file,
      versions,
    });
    expect(await kept()).toMatchInlineSnapshot(`
      {
        "Lantern.px <id>/v1.px": "one",
        "Lantern.px <id>/v2.px": "two",
        "Lantern.px <id>/v3.px": "three",
      }
    `);
    // No staging file left beside it.
    expect(await fs.readdir(path.dirname(file))).toEqual(["Lantern.px"]);
  });

  it("refuses a save over a file written since, and leaves it as it is", async () => {
    await fs.writeFile(file, "written by someone else");
    expect(
      await refusal(
        saveViewerFile({
          base: hashOf("one"),
          bytes: bytes("two"),
          file,
          versions,
        }),
      ),
    ).toBe("changed");
    expect(await fs.readFile(file, "utf8")).toBe("written by someone else");
    expect(await kept()).toEqual({});
  });

  it("refuses an empty save and a file that is gone", async () => {
    expect(
      await refusal(
        saveViewerFile({
          base: hashOf("one"),
          bytes: new Uint8Array(),
          file,
          versions,
        }),
      ),
    ).toBe("empty");
    expect(await fs.readFile(file, "utf8")).toBe("one");
    await fs.rm(file);
    expect(
      await refusal(
        saveViewerFile({
          base: hashOf("one"),
          bytes: bytes("two"),
          file,
          versions,
        }),
      ),
    ).toBe("missing");
  });

  it("keeps the permissions of the file it writes over", async () => {
    await fs.chmod(file, 0o600);
    await saveViewerFile({
      base: hashOf("one"),
      bytes: bytes("two"),
      file,
      versions,
    });
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it("keeps the newest twenty versions of a file", async () => {
    for (let n = 0; n < 25; n++) {
      await saveViewerFile({
        base: hashOf(n === 0 ? "one" : String(n - 1)),
        bytes: bytes(String(n)),
        file,
        versions,
      });
    }
    const names = Object.keys(await kept());
    expect([names.length, names.includes("Lantern.px <id>/v6.px")]).toEqual([
      20,
      true,
    ]);
    expect(names.includes("Lantern.px <id>/v5.px")).toBe(false);
  });
});

describe("restoreViewerVersion", () => {
  it("puts back what a save replaced, keeping the save", async () => {
    const saved = await saveViewerFile({
      base: hashOf("one"),
      bytes: bytes("two"),
      file,
      versions,
    });
    const restored = await restoreViewerVersion({
      base: saved.hash,
      copy: saved.kept,
      file,
      versions,
    });
    expect(await fs.readFile(file, "utf8")).toBe("one");
    expect(restored.hash).toBe(hashOf("one"));
    expect(await kept()).toMatchInlineSnapshot(`
      {
        "Lantern.px <id>/v1.px": "one",
        "Lantern.px <id>/v2.px": "two",
      }
    `);
  });

  it("refuses a copy from anywhere else", async () => {
    const elsewhere = path.join(root, "elsewhere.px");
    await fs.writeFile(elsewhere, "not kept");
    await expect(
      restoreViewerVersion({
        base: hashOf("one"),
        copy: elsewhere,
        file,
        versions,
      }),
    ).rejects.toThrow("not a version");
    expect(await fs.readFile(file, "utf8")).toBe("one");
  });
});
