import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  contentHash,
  KEPT_MAX_BYTES,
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
  it("keeps the file as it was before an opening's first save, and nothing for the saves after it", async () => {
    const first = await saveViewerFile({
      base: hashOf("one"),
      bytes: bytes("two"),
      file,
      keep: true,
      versions,
    });
    expect(first.hash).toBe(hashOf("two"));
    expect(await fs.readFile(file, "utf8")).toBe("two");
    await saveViewerFile({
      base: hashOf("two"),
      bytes: bytes("three"),
      file,
      keep: false,
      versions,
    });
    // The next opening's first save, then one saving what is already there.
    await saveViewerFile({
      base: hashOf("three"),
      bytes: bytes("four"),
      file,
      keep: true,
      versions,
    });
    await saveViewerFile({
      base: hashOf("four"),
      bytes: bytes("four"),
      file,
      keep: false,
      versions,
    });
    expect(await kept()).toMatchInlineSnapshot(`
      {
        "Lantern.px <id>/v1.px": "one",
        "Lantern.px <id>/v2.px": "three",
      }
    `);
    // No staging file left beside it.
    expect(await fs.readdir(path.dirname(file))).toEqual(["Lantern.px"]);
  });

  it("keeps no copy of a file too large to keep", async () => {
    const large = new Uint8Array(KEPT_MAX_BYTES + 1);
    await fs.writeFile(file, large);
    await saveViewerFile({
      base: contentHash(large),
      bytes: bytes("small"),
      file,
      keep: true,
      versions,
    });
    expect(await kept()).toEqual({});
  });

  it("refuses a save over a file written since, and leaves it as it is", async () => {
    await fs.writeFile(file, "written by someone else");
    expect(
      await refusal(
        saveViewerFile({
          base: hashOf("one"),
          bytes: bytes("two"),
          file,
          keep: true,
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
          keep: true,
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
          keep: true,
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
      keep: true,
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
        keep: true,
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
