import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { MountedFolder } from "../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { usePlaces } from "../test/helpers/use-places";
import { createBashEnv } from "./create-bash-env";
import { updatePermissionSettings } from "./permissions/rules";
import { CommandRuns, withCommandRuns } from "./shell-commands/command-runs";
import { workDir } from "./work-dir";
import { type WorkspaceServices } from "./workspace-services";
import { shellPath } from "./workspace-fs-layout";
import { getWorkspaceSkillsDir } from "./workspace-skills-dir";

/**
 * A script file run by name (`bash x.sh`): just-bash for one the agent wrote
 * or a skill came with, whose commands only it has, and the computer's own
 * shell for one in the person's folders.
 */
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let repo: string;
let work: string;
let skill: string;
let chatId: ChatId;
let services: WorkspaceServices;

/** Says which shell reads it: just-bash names itself in its version. */
const WHICH_SHELL =
  'case "$(bash --version)" in *just-bash*) echo built-in ;; *) echo own ;; esac\n';

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    folders: {
      repo: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("repo"),
        path: AbsolutePathSchema.parse(repo),
      },
    },
    services,
    sessionId,
  });
  const runs = new CommandRuns();
  const result = await withCommandRuns(runs, () =>
    bash.exec(command, { signal: AbortSignal.timeout(30_000) }),
  );
  return { ...result, ran: runs.rows() };
}

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "script-files-")),
  );
  const chatRoot = path.join(tmpDir, "chats", "test");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
  repo = path.join(tmpDir, "repo");
  work = workDir(chatId);
  skill = path.join(getWorkspaceSkillsDir(), "tidy");
  await fs.mkdir(path.join(repo, "scripts"), { recursive: true });
  await fs.mkdir(work, { recursive: true });
  await fs.mkdir(skill, { recursive: true });
  for (const folder of [path.join(repo, "scripts"), work, skill]) {
    await fs.writeFile(path.join(folder, "which.sh"), WHICH_SHELL);
  }
  await fs.symlink(
    path.join(repo, "scripts", "which.sh"),
    path.join(work, "link.sh"),
  );
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level: "allow",
        path: AbsolutePathSchema.parse(repo),
      },
    ],
  }));
});

afterAll(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.skipIf(process.platform === "win32")("a script in a repo", () => {
  it.each([
    ["bash", () => `bash '${repo}/scripts/which.sh'`],
    ["sh", () => `sh '${repo}/scripts/which.sh'`],
    ["options before it", () => `bash -eo pipefail '${repo}/scripts/which.sh'`],
    ["a relative path", () => `cd '${repo}' && bash scripts/which.sh`],
    ["a wrapper", () => `cd '${repo}' && env A=1 bash scripts/which.sh`],
    ["a link in the work folder", () => "bash link.sh"],
  ])("runs in the computer's own shell: %s", async (_name, command) => {
    expect((await run(command())).stdout).toBe("own\n");
  });

  it("gets its arguments, stdin, variables and folder, and its status comes back", async () => {
    await fs.writeFile(
      path.join(repo, "scripts", "all.sh"),
      [
        "trap 'echo cleaned' EXIT",
        'cd "$(dirname "${BASH_SOURCE[0]}")/.."',
        'echo "$PWD $1 $FOO $(cat)"',
        "sleep 0 & wait $!",
        "exit 7",
      ].join("\n"),
    );
    const result = await run(
      `cd '${repo}/..' && export FOO=foo; echo in | bash repo/scripts/all.sh 'a b' | cat; echo "\${PIPESTATUS[1]}"`,
    );
    expect(result).toMatchObject({
      stderr: "",
      stdout: `${repo} a b foo in\ncleaned\n7\n`,
    });
  });

  it("is recorded as the program that ran it", async () => {
    const { ran } = await run(`bash '${repo}/scripts/which.sh'`);
    expect(ran).toMatchObject([
      {
        name: "bash",
        program: expect.stringMatching(/\/bash$/),
        source: "path",
      },
    ]);
  });

  it("is held to the folder rules", async () => {
    const outside = path.join(tmpDir, "machine", "written.txt");
    await fs.writeFile(
      path.join(repo, "scripts", "write.sh"),
      `echo x > '${outside}' || exit 3\n`,
    );
    const result = await run(`bash '${repo}/scripts/write.sh'`);
    expect(result.exitCode).toBe(3);
    await expect(fs.stat(outside)).rejects.toThrow("ENOENT");
  });
});

describe("a script the built-in shell keeps", () => {
  it.each([
    ["the agent's own", () => "bash which.sh"],
    ["a skill's", () => `bash '${shellPath(skill)}/which.sh'`],
    [
      "one given with -c",
      () => `cd '${shellPath(repo)}' && bash -c '. scripts/which.sh'`,
    ],
    [
      "one on stdin",
      () => `cd '${shellPath(repo)}' && bash < scripts/which.sh`,
    ],
    [
      "one after -s",
      () =>
        `cd '${shellPath(repo)}' && bash -s scripts/which.sh < scripts/which.sh`,
    ],
  ])("%s", async (_name, command) => {
    const result = await run(command());
    expect(result).toMatchObject({ stderr: "", stdout: "built-in\n" });
    expect(result.ran).toContainEqual(
      expect.objectContaining({ name: "bash", source: "builtin" }),
    );
  });

  it("reaches our commands", async () => {
    await fs.writeFile(path.join(work, "ours.sh"), "instrument --help\n");
    expect((await run("bash ours.sh")).stdout).toContain("instrument");
  });

  it("says a missing file is missing", async () => {
    expect(await run(`bash '${shellPath(repo)}/none.sh'`)).toMatchObject({
      exitCode: 127,
      stderr: `bash: ${shellPath(repo)}/none.sh: No such file or directory\n`,
    });
  });

  // just-bash's own, which Windows and a repo cloned into the work folder get.
  it("finds its own folder and cleans up after itself", async () => {
    await fs.mkdir(path.join(work, "clone", "scripts"), { recursive: true });
    await fs.writeFile(
      path.join(work, "clone", "scripts", "build.sh"),
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "trap 'echo \"cleaned $?\"' EXIT",
        'cd "$(dirname "${BASH_SOURCE[0]}")/.." && basename "$PWD"',
        "false",
      ].join("\n"),
    );
    expect(await run("bash clone/scripts/build.sh")).toMatchObject({
      exitCode: 1,
      stdout: "clone\ncleaned 1\n",
    });
  });
});
