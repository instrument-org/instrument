import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { attachmentFileName, copyAttachment } from "./mail-attachments";

describe("attachmentFileName", () => {
  it.each([
    ["a path", "../../etc/hosts", "etc hosts"],
    ["another system's path", String.raw`C:\Users\a.txt`, "C Users a.txt"],
    ["a hidden file", ".zshrc", "zshrc"],
    ["nothing but dots", "...", "attachment"],
    ["nothing but refused characters", "???.pdf", "attachment.pdf"],
    ["words after the last dot", "v1.0 final draft", "v1.0 final draft"],
    ["another script", "献立表.pdf", "献立表.pdf"],
  ])("makes a file's name of %s", (_, name, expected) => {
    const { base, extension } = attachmentFileName(name);
    expect(`${base}${extension}`).toBe(expected);
  });

  it("cuts a long name and keeps its extension", () => {
    const { base, extension } = attachmentFileName(`${"L".repeat(300)}.txt`);
    expect(extension).toBe(".txt");
    expect(base.length).toBeLessThan(100);
  });
});

describe("copyAttachment", () => {
  it.skipIf(process.platform !== "darwin")(
    "keeps the mark macOS puts on a file from the internet",
    async () => {
      await using folder = await fs.mkdtempDisposable(
        path.join(os.tmpdir(), "mail-copy-"),
      );
      const file = path.join(folder.path, "0");
      await fs.writeFile(file, "#!/bin/sh\n");
      const mark = "0083;00000000;Mail;";
      execFileSync("/usr/bin/xattr", [
        "-w",
        "com.apple.quarantine",
        mark,
        file,
      ]);
      const copy = await copyAttachment(file, "setup.command", folder.path);
      expect(
        execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", copy], {
          encoding: "utf8",
        }).trim(),
      ).toMatch(/^[0-9a-f]{4};/);
    },
  );
});
