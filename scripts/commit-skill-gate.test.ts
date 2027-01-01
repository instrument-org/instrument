import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const HOOK = path.join(ROOT, ".claude/hooks/commit-skill-gate.sh");

describe.skipIf(process.platform === "win32")("commit-skill-gate.sh", () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "commit-skill-gate-"));
  });
  afterEach(() => {
    fs.rmSync(folder, { force: true, recursive: true });
  });

  /** What the hook answers a first commit in this repository, run from `folder`. */
  const firstCommit = () => {
    const transcript = path.join(folder, "session.jsonl");
    fs.writeFileSync(transcript, "{}\n");
    return execFileSync("bash", [HOOK], {
      cwd: folder,
      encoding: "utf8",
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
      ),
      input: JSON.stringify({
        cwd: ROOT,
        tool_input: { command: "git commit -m x" },
        transcript_path: transcript,
      }),
    });
  };

  it("refuses a session's first commit with the skill in the reason", () => {
    expect(firstCommit()).toContain("instrument-commit-message skill follows");
  });

  it("runs no Python module from the folder it is started in", () => {
    const ran = path.join(folder, "ran");
    fs.writeFileSync(
      path.join(folder, "json.py"),
      `open(${JSON.stringify(ran)}, "a").write("ran\\n")\n`,
    );
    const answer = firstCommit();
    expect(fs.existsSync(ran)).toBe(false);
    expect(answer).toContain("instrument-commit-message skill follows");
  });
});
