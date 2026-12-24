import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { claudeCodeRelease } from "./release";

/**
 * Where the suites that run Claude Code keep the copies they download, one
 * folder per version, for every checkout on the computer: a copy is 300 MB.
 */
const CACHE = join(homedir(), ".cache", "instrument-claude-code");

/**
 * The Claude Code the app runs: the release the Agent SDK's manifest names,
 * downloaded from npm once and checked against Anthropic's checksum, so a live
 * suite probes what people run rather than whatever `claude` this computer has.
 * `CLAUDE_CODE_CLI` names another to run instead.
 */
export function shippedClaudeCode() {
  const asked = process.env.CLAUDE_CODE_CLI;
  if (asked !== undefined && asked !== "") {
    return asked;
  }
  const release = claudeCodeRelease();
  if (!release) {
    throw new Error(
      `Claude Code isn't built for ${process.platform}-${process.arch}.`,
    );
  }
  const folder = join(CACHE, release.version);
  const binary = join(folder, release.binary);
  if (existsSync(binary)) {
    return binary;
  }
  // A folder of its own, since vitest runs the suites in parallel and each
  // downloads the release when none has yet.
  mkdirSync(CACHE, { recursive: true });
  const staging = mkdtempSync(`${folder}.download-`);
  try {
    // Run in the folder with no path of ours to pass: npm is a script on
    // Windows, which only a shell runs, and a GNU tar there reads `C:` as a
    // remote host.
    const tarball = execFileSync(
      "npm",
      ["pack", `${release.packageName}@${release.packageVersion}`, "--silent"],
      {
        cwd: staging,
        encoding: "utf8",
        shell: process.platform === "win32",
      },
    ).trim();
    execFileSync("tar", ["-xzf", tarball, `package/${release.binary}`], {
      cwd: staging,
    });
    const extracted = join(staging, "package", release.binary);
    const checksum = createHash("sha256")
      .update(readFileSync(extracted))
      .digest("hex");
    if (checksum !== release.sha256) {
      throw new Error(
        `Claude Code ${release.version} didn't match Anthropic's checksum.`,
      );
    }
    chmodSync(extracted, 0o755);
    mkdirSync(folder, { recursive: true });
    renameSync(extracted, binary);
    return binary;
  } finally {
    rmSync(staging, { force: true, recursive: true });
  }
}
