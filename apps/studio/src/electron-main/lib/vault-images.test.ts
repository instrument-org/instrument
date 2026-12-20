import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findImage, findLinked } from "./vault-images";

let top: string;

beforeEach(async () => {
  top = await fs.realpath(
    await fs.mkdtemp(path.join(tmpdir(), "vault-images-")),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(top, { force: true, recursive: true });
});

/** Writes an empty file at each path under `top`, making its folders. */
async function files(...paths: string[]) {
  for (const each of paths) {
    const at = path.join(top, each);
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, "");
  }
}

/** Where `src` in the note at `note` (both under `top`) finds its picture, or with `find` its file, from `top`. */
async function found(note: string, src: string, find = findImage) {
  const at = await find({ file: path.join(top, note), src });
  return path.relative(top, at).split(path.sep).join("/");
}

describe("in an Obsidian vault", () => {
  beforeEach(async () => {
    await fs.mkdir(path.join(top, "vault", ".obsidian"), { recursive: true });
  });

  it.each([
    [
      "beside the note",
      ["vault/notes/pic.png", "vault/pic.png"],
      "pic.png",
      "vault/notes/pic.png",
    ],
    [
      "from the vault's top",
      ["vault/pics/pic.png", "vault/notes/pics/x.png"],
      "pics/pic.png",
      "vault/pics/pic.png",
    ],
    [
      "by name, under the note's folder first",
      ["vault/a/pic.png", "vault/notes/deep/er/pic.png"],
      "pic.png",
      "vault/notes/deep/er/pic.png",
    ],
    [
      "by name, the shortest path",
      ["vault/a/b/pic.png", "vault/z/pic.png"],
      "pic.png",
      "vault/z/pic.png",
    ],
    [
      "by name, then the first by name",
      ["vault/b/pic.png", "vault/a/pic.png"],
      "pic.png",
      "vault/a/pic.png",
    ],
    ["by name, case aside", ["vault/a/Pic.PNG"], "pic.png", "vault/a/Pic.PNG"],
    [
      "by the end of its path",
      ["vault/x/pic.png", "vault/a/sub/pic.png"],
      "sub/pic.png",
      "vault/a/sub/pic.png",
    ],
    [
      "not by name for a path from the note's folder",
      ["vault/a/pic.png"],
      "./pic.png",
      "vault/notes/pic.png",
    ],
    [
      "not in a folder whose name starts with a dot",
      ["vault/.trash/pic.png"],
      "pic.png",
      "vault/notes/pic.png",
    ],
  ])("finds a picture %s", async (_case, paths, src, expected) => {
    await files("vault/notes/note.md", ...paths);
    expect(await found("vault/notes/note.md", src)).toBe(expected);
  });

  it("finds the note a wikilink names by name, and a picture only as a picture", async () => {
    await files("vault/notes/note.md", "vault/Daily/2026-12-10.md");
    expect(
      await found("vault/notes/note.md", "2026-12-10.md", findLinked),
    ).toBe("vault/Daily/2026-12-10.md");
    expect(await found("vault/notes/note.md", "2026-12-10.md")).toBe(
      "vault/notes/2026-12-10.md",
    );
  });

  it("finds a picture from the vault's top for a path that starts with /", async () => {
    await files("vault/pics/pic.png");
    expect(await found("vault/notes/note.md", "/pics/pic.png")).toBe(
      "vault/pics/pic.png",
    );
  });

  it("finds a picture put in the attachment folder after the vault was listed", async () => {
    await files("vault/a/first.png");
    await fs.writeFile(
      path.join(top, "vault/.obsidian/app.json"),
      JSON.stringify({ attachmentFolderPath: "Attachments" }),
    );
    expect(await found("vault/notes/note.md", "first.png")).toBe(
      "vault/a/first.png",
    );
    await files("vault/Attachments/Pasted image.png");
    expect(await found("vault/notes/note.md", "Pasted image.png")).toBe(
      "vault/Attachments/Pasted image.png",
    );
  });

  it("lists the vault again for a picture it lacks once the list is a few seconds old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await files("vault/a/first.png");
    expect(await found("vault/notes/note.md", "first.png")).toBe(
      "vault/a/first.png",
    );
    await files("vault/b/later.png");
    vi.advanceTimersByTime(5000);
    expect(await found("vault/notes/note.md", "later.png")).toBe(
      "vault/b/later.png",
    );
  });
});

it("finds a picture only beside a note in no vault", async () => {
  await files("plain/notes/note.md", "plain/a/pic.png");
  expect(await found("plain/notes/note.md", "pic.png")).toBe(
    "plain/notes/pic.png",
  );
});
