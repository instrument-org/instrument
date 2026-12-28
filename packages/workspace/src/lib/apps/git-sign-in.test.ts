import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { forgetApps } from "../../test/helpers/seed-app";
import { createBashEnv } from "../create-bash-env";
import { gitBinaryPath, gitSubprocessEnv } from "../git";
import { bwrapAvailable, seatbeltAvailable } from "../native-sandbox";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appCommandGate } from "./command-gate";
import { commandSignIn } from "./command-sign-ins";
import { type AppConnection } from "./connection";
import { gitSignIn } from "./git-sign-in";
import { setUpCommand } from "./set-up";
import { loadApp } from "./store";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";

const TOKEN = "made-up-token-0123";
const gh = commandSignIn("gh")!;
const sessionId = StoreId.newSessionId();
const previous = getWorkspaceConfig();
const standIn = vi.hoisted(() => ({ git: undefined as string | undefined }));

vi.mock(import("../git"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    gitBinaryPath: () => standIn.git ?? original.gitBinaryPath(),
  };
});

/** Stands in for git against a private repository on github.com: it works with the token and fails as git does without one. */
const GIT = `#!/bin/sh
if [ "$INSTRUMENT_GITHUB_TOKEN" = expired ]; then
  echo "fatal: Authentication failed for 'https://github.com/sam/recipes/'" >&2; exit 128
fi
if [ -n "$INSTRUMENT_GITHUB_TOKEN" ]; then echo "in as $INSTRUMENT_GITHUB_TOKEN"; exit 0; fi
echo "fatal: could not read Username for 'https://github.com': terminal prompts disabled" >&2
exit 128
`;

let tmpDir: string;
let binDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({ chatId, services, sessionId });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

async function connection(status: AppConnection["status"]) {
  await setUpCommand(gh);
  const { manifestHash, slug } = (await loadApp(gh.slug))._unsafeUnwrap();
  await services.apps.connections.change(slug, () => ({
    manifestHash,
    status,
    updatedAt: Date.now(),
  }));
}

async function writeGh(token: string) {
  if (process.platform === "win32") {
    await fs.writeFile(path.join(binDir, "gh.cmd"), `@echo ${token}\r\n`);
    return;
  }
  await fs.writeFile(
    path.join(binDir, "gh"),
    `#!/bin/sh\n[ "$*" = "auth token --hostname github.com" ] && printf '%s' "${token}"\n`,
    { mode: 0o755 },
  );
}

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "git-sign-in-")),
  );
  binDir = path.join(tmpDir, "bin");
  const home = path.join(tmpDir, "home");
  const chatRoot = path.join(tmpDir, "chats", "test");
  for (const folder of [chatRoot, binDir, home]) {
    await fs.mkdir(folder, { recursive: true });
  }
  await writeGh(TOKEN);
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", `${binDir}${path.delimiter}${process.env.PATH ?? ""}`);
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    nativeSandbox: true,
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
});

afterEach(async () => {
  standIn.git = undefined;
  await forgetApps();
  setWorkspaceConfig(previous);
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.runIf(seatbeltAvailable() || bwrapAvailable())(
  "git run in a chat against github.com",
  () => {
    beforeEach(async () => {
      standIn.git = path.join(binDir, "git-stand-in");
      await fs.writeFile(standIn.git, GIT, { mode: 0o755 });
    });

    it("pushes with gh's sign-in once gh is connected, and hides the token", async () => {
      await connection("connected");

      expect(await run("git push origin main")).toMatchObject({
        exitCode: 0,
        stderr: "",
        stdout: "in as <token>\n",
      });
    });

    it("gives no sign-in to a command that stays on this computer", async () => {
      await connection("connected");

      expect((await run("git commit -m x")).exitCode).toBe(128);
    });

    // `2>&1` gives git one pipe for both, so its error arrives as stdout.
    it.each(["git push origin main", "git push origin main 2>&1"])(
      "names what to connect where gh is not connected: %s",
      async (command) => {
        const result = await run(command);

        expect(result.exitCode).toBe(128);
        expect(result.stdout + result.stderr).toContain(
          'Ask with connect_app for "github-cli"',
        );
      },
    );

    it("says the sign-in was turned down where GitHub refuses it", async () => {
      await connection("connected");
      await writeGh("expired");

      expect((await run("git push origin main")).stderr).toContain(
        "GitHub turned it down",
      );
    });

    it("says the person declined, and does not say to ask again", async () => {
      await connection("declined");

      expect((await run("git push origin main")).stderr).toContain(
        "which they chose not to connect",
      );
    });

    it("says gh is signed out where it has no token to give", async () => {
      await connection("connected");
      await writeGh("");

      expect((await run("git push origin main")).stderr).toContain(
        "Ask the user to run `gh auth login`",
      );
    });
  },
);

describe("the config git is given", () => {
  async function git(args: string[], input?: string) {
    usePlaces({ nativeSandbox: false });
    await connection("connected");
    const { config, env } = await gitSignIn((name) =>
      appCommandGate(services.apps, name),
    );
    const child = promisify(execFile)(
      gitBinaryPath(),
      [
        ...["credential.helper=", ...config].flatMap((entry) => ["-c", entry]),
        ...args,
      ],
      { cwd: tmpDir, env: { ...process.env, ...gitSubprocessEnv(), ...env } },
    );
    child.child.stdin?.end(input);
    return child;
  }

  it("answers for github.com and for no other site", async () => {
    const ask = (host: string) =>
      git(["credential", "fill"], `protocol=https\nhost=${host}\n\n`);

    expect((await ask("github.com")).stdout).toContain(`password=${TOKEN}`);
    await expect(ask("github.com.example.com")).rejects.toThrow(
      "could not read Username",
    );
  });

  it.each(["git@github.com:sam/recipes", "ssh://git@github.com/sam/recipes"])(
    "sends %s over https",
    async (address) => {
      expect((await git(["ls-remote", "--get-url", address])).stdout).toBe(
        "https://github.com/sam/recipes\n",
      );
    },
  );
});
