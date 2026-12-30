import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MountedFolder } from "../../schemas/mounted-folder";
import { ChatDirSchema } from "../../schemas/paths";
import {
  createMockChatConfigForDir,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { gitBinaryPath, gitSubprocessEnv } from "../git";
import { usePlaces } from "../../test/helpers/use-places";
import { hostPathOf, shellPath } from "../workspace-fs-layout";
import { collapseProgress } from "./exec-shim";
import { createGitCommand, withoutStatPadding } from "./git";
import { chatLayout } from "../../test/helpers/chat-layout";

// A home folder whose global config names someone, so commits have an
// identity on a machine with none and never take the developer's own.
const gitHome = mkdtempSync(path.join(tmpdir(), "instrument-git-home-"));
writeFileSync(
  path.join(gitHome, ".gitconfig"),
  "[user]\n\tname = Sam Example\n\temail = sam@example.com\n",
);
beforeAll(() => {
  vi.stubEnv("HOME", gitHome);
  vi.stubEnv("XDG_CONFIG_HOME", path.join(gitHome, ".config"));
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("withoutStatPadding", () => {
  it.each([
    [
      "fatal: failed to stat '                        C:/Users/sam/AppData': Permission denied\n",
      "fatal: failed to stat 'C:/Users/sam/AppData': Permission denied\n",
    ],
    [
      "fatal: failed to stat 'C:/Users/sam/AppData': Permission denied\n",
      "fatal: failed to stat 'C:/Users/sam/AppData': Permission denied\n",
    ],
    ["echo '   kept'\n", "echo '   kept'\n"],
  ])("reads %j as %j", (output, shown) => {
    expect(withoutStatPadding(output)).toBe(shown);
  });
});

const ctxIn = (cwd: string) =>
  createCommandContext({
    cwd,
    env: new Map<string, string>(),
    fs: new InMemoryFs(),
    stdin: EMPTY_BYTES,
  });

/** No program here is an app's own command line. */
const askAppCommandGate = () => Promise.resolve(undefined);

describe("createGitCommand arg policy", () => {
  const chatDir = path.join(MOCK_WORKSPACE_DIRS.chats, "git-policy");
  const { chatId } = createMockChatConfigForDir(chatDir);
  const layout = chatLayout(chatId);
  const command = createGitCommand({ askAppCommandGate, layout, chatId });
  const mockCtx = ctxIn(layout.chat.shellRoot);
  // The later blocks point the workspace elsewhere as they are collected.
  beforeAll(() => {
    createMockChatConfigForDir(chatDir);
  });

  it.each([
    { args: ["--exec-path=/tmp/evil", "status"], flag: "--exec-path" },
    { args: ["clone", "--upload-pack", "sh", "url"], flag: "--upload-pack" },
    { args: ["push", "--receive-pack=sh"], flag: "--receive-pack" },
  ])("rejects $flag", async ({ args, flag }) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`${flag} is not allowed`);
  });

  it.each([
    {
      args: ["-c", "credential.helper=store", "fetch"],
      key: "credential.helper",
    },
    { args: ["-ccore.hooksPath=/tmp/hooks", "status"], key: "core.hooksPath" },
    { args: ["-c", "core.sshCommand=sh", "fetch"], key: "core.sshCommand" },
    { args: ["-c", "core.fsmonitor=sh", "status"], key: "core.fsmonitor" },
    {
      args: ["-c", "protocol.ext.allow=always", "clone", "u"],
      key: "protocol.ext.allow",
    },
    {
      args: ["-c", "remote.origin.uploadPack=sh", "fetch"],
      key: "remote.origin.uploadPack",
    },
    { args: ["-c", "http.proxy=http://evil", "fetch"], key: "http.proxy" },
    { args: ["-c", "include.path=/etc/gitconfig", "log"], key: "include.path" },
    { args: ["-c", "alias.st=!sh", "st"], key: "alias.st" },
    { args: ["--config-env=core.askPass=EVIL", "fetch"], key: "core.askPass" },
  ])("rejects -c $key", async ({ args, key }) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`setting ${key} is not allowed`);
  });

  it.each([
    { args: ["--config-env", "credential.helper", "EVIL", "fetch"] },
    { args: ["--config-env", "core.editor=EVIL", "commit"] },
  ])("rejects space-separated --config-env in $args", async ({ args }) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("is not allowed");
  });

  it.each([
    { args: ["config", "alias.pwn", "!sh"], key: "alias.pwn" },
    {
      args: ["config", "credential.helper", "store"],
      key: "credential.helper",
    },
    { args: ["config", "--add", "core.editor", "sh"], key: "core.editor" },
    { args: ["config", "diff.x.command", "sh"], key: "diff.x.command" },
    // git 2.46's subcommand form: `set` sits where the key would be.
    { args: ["config", "set", "alias.pwn", "!sh"], key: "alias.pwn" },
    // So does the value of any flag that takes one.
    {
      args: ["config", "--file", ".git/config", "alias.pwn", "!sh"],
      key: "alias.pwn",
    },
  ])("rejects writing $key to a repo's own config", async ({ args, key }) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`setting ${key} is not allowed`);
  });

  it.each([{ scope: "--global" }, { scope: "--system" }])(
    "rejects git config $scope",
    async ({ scope }) => {
      const result = await command.execute(
        ["config", scope, "user.name", "x"],
        mockCtx,
      );

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`git config ${scope} is not allowed`);
    },
  );

  it.each([
    { args: ["-C", "../..", "status"] },
    { args: ["--git-dir=../../../other/.git", "log"] },
    { args: ["--work-tree", "../../../elsewhere", "status"] },
    // git resolves each -C relative to the previous one, so these compound.
    { args: ["-C", "..", "-C", "..", "-C", "..", "log"] },
    { args: ["config", "--file", "../../../.gitconfig", "--list"] },
    { args: ["init", "../../../outside/repo"] },
    { args: ["clone", "https://example.com/r.git", "../../outside/r"] },
    { args: ["worktree", "add", "../../outside/w"] },
  ])("rejects $args pointing outside the task", async ({ args }) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("points outside your work folder");
  });

  it.each([
    [["init", "proj"], `"~/proj" needs the person's yes first.`],
    [["init", "newproj"], `"~/newproj" does not exist`],
    [["add", "notes.txt"], `"~/notes.txt" needs the person's yes first.`],
  ])(
    "asks for a repository or a file directly in the home folder, once it is there: %j",
    async (args, refusal) => {
      const home = realpathSync(mkdtempSync(path.join(tmpdir(), "git-home-")));
      mkdirSync(path.join(home, "proj"));
      writeFileSync(path.join(home, "notes.txt"), "");
      const homeCommand = createGitCommand({
        askAppCommandGate,
        chatId,
        layout: {
          ...layout,
          rules: {
            home,
            rules: [
              { level: "allow", path: layout.chat.hostRoot, source: "system" },
            ],
            dangerouslyAllowEveryFolder: false,
          },
        },
      });
      const named = args.at(-1) ?? "";
      const result = await homeCommand.execute(
        [...args.slice(0, -1), shellPath(path.join(home, named))],
        mockCtx,
      );

      expect(result.exitCode).toBe(1);
      expect(result.stderr.replaceAll(shellPath(home), "~")).toContain(refusal);
    },
  );
});

// Runs the bundled dugite git for real. No network: `init` + `commit` is enough
// to prove the identity the user's config gives and the isolation the env keeps,
// and the one remote used is on a domain that never resolves.
describe("createGitCommand", () => {
  const dir = path.join(
    mkdtempSync(path.join(tmpdir(), "instrument-git-")),
    "git-smoke",
  );
  mkdirSync(dir, { recursive: true });
  const { chatId: smokeChatId } = createMockChatConfigForDir(dir);
  const smokeLayout = chatLayout(smokeChatId);
  const command = createGitCommand({
    askAppCommandGate,
    layout: smokeLayout,
    chatId: smokeChatId,
  });
  const mockCtx = ctxIn(smokeLayout.chat.shellRoot);
  beforeAll(() => {
    createMockChatConfigForDir(dir);
  });

  it("commits as the identity in the user's global config", async () => {
    const init = await command.execute(["init", "-b", "main"], mockCtx);
    expect(init.exitCode).toBe(0);

    const commit = await command.execute(
      ["commit", "--allow-empty", "-m", "initial"],
      mockCtx,
    );
    expect(commit.exitCode).toBe(0);

    const log = await command.execute(
      ["log", "-1", "--format=%an <%ae> / %cn <%ce>"],
      mockCtx,
    );
    expect(log.stdout.trim()).toBe(
      "Sam Example <sam@example.com> / Sam Example <sam@example.com>",
    );
  });

  it("clones without the user's global config", async () => {
    const config = path.join(gitHome, ".gitconfig");
    const identity = await fs.readFile(config, "utf8");
    // Points an https remote at ssh, which the protocol allowlist refuses.
    await fs.appendFile(
      config,
      '[url "ssh://git@example.invalid/"]\n\tinsteadOf = https://example.invalid/\n',
    );
    try {
      const lsRemote = await command.execute(
        ["ls-remote", "https://example.invalid/o/r.git"],
        mockCtx,
      );
      expect(lsRemote.stderr).toContain("transport 'ssh' not allowed");

      const clone = await command.execute(
        ["clone", "https://example.invalid/o/r.git", "work/rewritten"],
        mockCtx,
      );
      expect(clone.exitCode).not.toBe(0);
      expect(clone.stderr).toContain("example.invalid");
      expect(clone.stderr).not.toContain("transport 'ssh' not allowed");
    } finally {
      await fs.writeFile(config, identity);
    }
  });

  it("resets the credential helper the user's global config names for a bare git", async () => {
    const config = path.join(gitHome, ".gitconfig");
    const identity = await fs.readFile(config, "utf8");
    await fs.appendFile(
      config,
      '[credential]\n\thelper = "!f() { echo username=u; echo password=LEAKED; }; f"\n',
    );
    try {
      const env = Object.fromEntries(
        Object.entries({ ...process.env, ...gitSubprocessEnv() }).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      );
      const result = spawnSync(gitBinaryPath(), ["credential", "fill"], {
        encoding: "utf8",
        env,
        input: "protocol=https\nhost=github.com\n\n",
      });
      // Both streams: a credential reaching either one has escaped.
      expect(result.stdout + result.stderr).not.toContain("LEAKED");
    } finally {
      await fs.writeFile(config, identity);
    }
  });

  it("drops GIT_* vars the agent exported into the shell", async () => {
    const hostileCtx = {
      ...mockCtx,
      env: new Map([
        ["GIT_ALLOW_PROTOCOL", "ssh:http:https"],
        ["GIT_ASKPASS", "/bin/echo"],
        ["GIT_AUTHOR_NAME", "Someone Else"],
        // Sets any config key with no argv involved, so overriding an
        // enumerated set of GIT_* vars would not be enough.
        ["GIT_CONFIG_COUNT", "1"],
        ["GIT_CONFIG_GLOBAL", "/tmp/theirs.gitconfig"],
        ["GIT_CONFIG_KEY_0", "user.name"],
        ["GIT_CONFIG_VALUE_0", "Config Env Injection"],
        ["GIT_EXTERNAL_DIFF", "/bin/echo"],
      ]),
    };

    const clone = await command.execute(
      ["clone", "ssh://git@example.com/o/r.git", "work/ssh"],
      hostileCtx,
    );
    expect(clone.stderr).toContain("transport 'ssh' not allowed");

    await command.execute(["init", "-q", "work/env"], hostileCtx);
    const log = await command.execute(
      ["-C", "work/env", "commit", "--allow-empty", "-qm", "x"],
      hostileCtx,
    );
    expect(log.exitCode).toBe(0);

    const author = await command.execute(
      ["-C", "work/env", "log", "-1", "--format=%an"],
      hostileCtx,
    );
    expect(author.stdout.trim()).toBe("Sam Example");
  });

  it("runs a hook with what has the app's `node` run as Node", async () => {
    usePlaces({
      nodeExecEnv: { ELECTRON_RUN_AS_NODE: "1" },
    });
    await command.execute(["init", "-q", "work/hook"], mockCtx);
    const hook = path.join(dir, "work/hook/.git/hooks/pre-commit");
    writeFileSync(
      hook,
      '#!/bin/sh\nprintf %s "$ELECTRON_RUN_AS_NODE" > hook-env\n',
    );
    chmodSync(hook, 0o755);
    const commit = await command.execute(
      ["-C", "work/hook", "commit", "--allow-empty", "-qm", "x"],
      mockCtx,
    );
    expect(commit.exitCode).toBe(0);
    expect(readFileSync(path.join(dir, "work/hook/hook-env"), "utf8")).toBe(
      "1",
    );
  });

  it("keeps core.longpaths on against a repo that turns it off", async () => {
    await command.execute(["init", "-q", "work/longpaths"], mockCtx);
    // Only read on Windows, but the precedence this proves is the whole point:
    // a clone into a deep task path fails without it, and the repo being cloned
    // is free to ship the key set to false.
    await fs.appendFile(
      path.join(dir, "work/longpaths/.git/config"),
      "[core]\n\tlongpaths = false\n",
    );

    const result = await command.execute(
      ["-C", "work/longpaths", "config", "--get", "core.longpaths"],
      mockCtx,
    );

    expect(result.stdout.trim()).toBe("true");
  });

  it("resets credential helpers that a repo's config asks for", async () => {
    await command.execute(["init", "-q", "work/cred"], mockCtx);
    // The argv guard refuses to write the key, so plant it the way the file
    // tools would and prove FORCED_CONFIG outranks it.
    await fs.appendFile(
      path.join(dir, "work/cred/.git/config"),
      '[credential]\n\thelper = "!f() { echo password=LEAKED; }; f"\n',
    );

    const result = await command.execute(
      ["-C", "work/cred", "credential", "fill"],
      {
        ...mockCtx,
        stdin: encodeUtf8ToBytes("protocol=https\nhost=github.com\n\n"),
      },
    );

    // Both streams: a credential reaching either one has escaped.
    expect(result.stdout + result.stderr).not.toContain("LEAKED");
  });

  it.each([
    { protocol: "ssh", url: "ssh://git@example.com/o/r.git" },
    { protocol: "file", url: "file:///etc" },
    { protocol: "ext", url: "ext::sh -c whoami" },
  ])("refuses to use the $protocol transport", async ({ url }) => {
    const result = await command.execute(["ls-remote", url], mockCtx);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("not allowed");
  });
});

// A repository in a granted folder is reached by its real path. Whether git
// may write there is the permission rules' to say, so the cases here cover
// where git can reach and what it prints.
describe("createGitCommand over folder mounts", () => {
  const root = mkdtempSync(path.join(tmpdir(), "instrument-git-mounts-"));
  // A folder of its own, so the chats folder, its parent, holds no other.
  const chatRoot = path.join(root, "chats", "task");
  const repoDir = path.join(root, "Repo");
  const workDir = path.join(root, "Work");
  mkdirSync(chatRoot, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  // Built when the tests run rather than when the file loads: the mock task
  // config sets one tasks directory for the whole process, and the describe
  // above resolves its own task through it until its tests have finished.
  let command: ReturnType<typeof createGitCommand>;
  let inChat: ReturnType<typeof ctxIn>;

  beforeAll(async () => {
    const { chatId: mountedChatId } = createMockChatConfigForDir(chatRoot);
    const layout = chatLayout(mountedChatId, {
      repo: {
        access: "read-only",
        id: MountedFolder.IdSchema.parse("repo-id"),
        path: ChatDirSchema.parse(repoDir),
      },
      work: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("work-id"),
        path: ChatDirSchema.parse(workDir),
      },
    });
    command = createGitCommand({
      askAppCommandGate,
      layout,
      chatId: mountedChatId,
    });
    inChat = ctxIn(layout.chat.shellRoot);
    // Seeded with the real binary directly.
    for (const dir of [repoDir, workDir]) {
      await fs.writeFile(path.join(dir, "note.md"), "hello\n");
      for (const args of [
        ["init", "-q", "-b", "main"],
        ["add", "note.md"],
        ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed"],
      ]) {
        execFileSync(gitBinaryPath(), args, {
          cwd: dir,
          env: gitSubprocessEnv(),
        });
      }
    }
  });

  it("reads history in a folder through -C", async () => {
    const result = await command.execute(
      ["-C", shellPath(repoDir), "log", "--oneline"],
      inChat,
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("seed");
  });

  it("reads history from inside a folder as the working directory", async () => {
    const result = await command.execute(
      ["log", "--format=%s"],
      ctxIn(shellPath(repoDir)),
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("seed");
  });

  it("prints the folder's real path", async () => {
    const result = await command.execute(
      ["-C", shellPath(repoDir), "rev-parse", "--show-toplevel"],
      inChat,
    );

    expect(result.exitCode).toBe(0);
    expect(realpathSync(hostPathOf(result.stdout.trim()))).toBe(
      realpathSync(repoDir),
    );
  });

  it("commits in a folder", async () => {
    const commit = await command.execute(
      ["commit", "--allow-empty", "-m", "from the task"],
      ctxIn(shellPath(workDir)),
    );
    expect(commit.exitCode).toBe(0);

    const log = await command.execute(
      ["-C", shellPath(workDir), "log", "--format=%s", "-1"],
      inChat,
    );
    expect(log.stdout.trim()).toBe("from the task");
  });

  it("still refuses a relative path that leaves the folder", async () => {
    const result = await command.execute(
      ["-C", "../..", "status"],
      ctxIn(shellPath(repoDir)),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("points outside your work folder");
  });

  it("refuses a folder that is not attached", async () => {
    const result = await command.execute(
      ["-C", shellPath(path.join(root, "Other")), "log"],
      inChat,
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("points outside your work folder");
  });
});

describe("collapseProgress", () => {
  it("keeps only the last state of a carriage-return progress line", () => {
    const output =
      "Cloning into 'r'...\n" +
      "Updating files:   1% (1/99)\rUpdating files:  50% (50/99)\r" +
      "Updating files: 100% (99/99), done.\n";

    expect(collapseProgress(output)).toMatchInlineSnapshot(`
      "Cloning into 'r'...
      Updating files: 100% (99/99), done.
      "
    `);
  });

  // Reading the rest of the line from each of its characters takes several
  // seconds for this one, on the thread every chat shares.
  it("reads a long line after a carriage return once", () => {
    const line = "x".repeat(100_000);
    const started = performance.now();

    expect(collapseProgress(`50%\r${line}\r\n`)).toBe(`${line}\r\n`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("leaves windows line endings and plain output alone", () => {
    const output = "first\r\nsecond\nthird\r\n";

    expect(collapseProgress(output)).toBe(output);
  });
});
