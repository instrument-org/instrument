import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
import { bwrapAvailable, seatbeltAvailable } from "../native-sandbox";
import { updatePermissionSettings } from "../permissions/rules";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { commandSignIn, commandStanding } from "./command-sign-ins";
import { type AppConnection } from "./connection";
import { setUpCommand } from "./set-up";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";
import { type WorkspaceServices } from "../workspace-services";

const TOKEN = "made-up-token-0123";
const sessionId = StoreId.newSessionId();
const previous = getWorkspaceConfig();
const gh = commandSignIn("gh")!;
const stripe = commandSignIn("stripe")!;

let tmpDir: string;
let home: string;
let binDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

/**
 * Stands in for `gh`: its token is in a folder a chat's commands may not
 * read, so only a copy run outside the sandbox can print it, and a command
 * is signed in by the variable alone.
 */
function ghScript(tokenFile: string) {
  return `#!/bin/sh
case "$*" in
  "auth token --hostname github.com") cat "${tokenFile}" ;;
  "config get user --host github.com") echo sam ;;
  "settings") ls "$GH_CONFIG_DIR"; echo "$GH_CONFIG_DIR" > "$GH_CONFIG_DIR/config.yml"; cat "$GH_CONFIG_DIR/config.yml" ;;
  "print") echo "$GH_TOKEN" ;;
  *) if [ "$GH_TOKEN" = "${TOKEN}" ]; then echo "signed in"; else echo "signed out"; fi
     cat "${tokenFile}" 2>/dev/null ;;
esac
exit 0
`;
}

async function run(command: string) {
  const bash = await createBashEnv({ chatId, services, sessionId });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

async function connection(
  signIn: typeof gh,
  status: AppConnection["status"] = "connected",
) {
  await setUpCommand(signIn);
  const { manifestHash, slug } = (await loadApp(signIn.slug))._unsafeUnwrap();
  await services.apps.connections.change(slug, () => ({
    manifestHash,
    status,
    updatedAt: Date.now(),
  }));
}

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "command-sign-ins-")),
  );
  home = path.join(tmpDir, "home");
  binDir = path.join(tmpDir, "bin");
  const closed = path.join(tmpDir, "closed");
  const chatRoot = path.join(tmpDir, "chats", "test");
  for (const folder of [chatRoot, binDir, closed, home]) {
    await fs.mkdir(folder, { recursive: true });
  }
  await fs.writeFile(path.join(closed, "token"), `${TOKEN}\n`);
  await fs.writeFile(
    path.join(binDir, "gh"),
    ghScript(path.join(closed, "token")),
    { mode: 0o755 },
  );
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", `${binDir}${path.delimiter}${process.env.PATH ?? ""}`);
  for (const name of [...gh.ownVariables, ...stripe.ownVariables]) {
    vi.stubEnv(name, undefined);
  }
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    nativeSandbox: true,
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level: "ask",
        path: AbsolutePathSchema.parse(closed),
      },
    ],
  }));
});

afterEach(async () => {
  await forgetApps();
  setWorkspaceConfig(previous);
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.runIf(seatbeltAvailable() || bwrapAvailable())(
  "a command line run in a chat",
  () => {
    it("waits until it is connected", async () => {
      const result = await run("gh pr list");

      expect(result).toMatchObject({ exitCode: 1, stdout: "" });
      expect(result.stderr).toContain('Ask with connect_app for "github-cli"');
    });

    it("is signed in once connected, with its own folder still closed", async () => {
      await connection(gh);

      expect(await run("gh pr list")).toMatchObject({
        exitCode: 0,
        stderr: "",
        stdout: "signed in\n",
      });
    });

    it("keeps the token out of what the agent reads", async () => {
      await connection(gh);

      expect((await run("gh print")).stdout).toBe("<token>\n");
    });

    it("runs without the sign-in the person declined, and says so", async () => {
      await connection(gh, "declined");
      const result = await run("gh pr list");

      expect(result.stdout).toBe("signed out\n");
      expect(result.stderr).toContain("which they chose not to connect");
    });

    it("gives no sign-in to a copy the chat wrote", async () => {
      await connection(gh);
      const result = await run(
        `mkdir tools && cp "${binDir}/gh" tools/gh && ./tools/gh pr list`,
      );

      expect(result.stdout).toBe("signed out\n");
    });

    it("runs a version manager's link by the command's own name", async () => {
      const manager = path.join(binDir, "manager");
      const script = await fs.readFile(path.join(binDir, "gh"), "utf8");
      await fs.rm(path.join(binDir, "gh"));
      await fs.writeFile(
        manager,
        script.replace("\n", '\n[ "${0##*/}" = gh ] || exit 1\n'),
        { mode: 0o755 },
      );
      await fs.symlink(manager, path.join(binDir, "gh"));
      await connection(gh);

      expect(await commandStanding(gh)).toMatchObject({ kind: "signed-in" });
      expect((await run("gh pr list")).stdout).toBe("signed in\n");
    });

    it("has a settings folder of its own to write for each run, gone after it", async () => {
      await connection(gh);
      const folders = [await run("gh settings"), await run("gh settings")].map(
        ({ stdout }) => stdout.trim(),
      );

      expect(new Set(folders).size).toBe(2);
      for (const folder of folders) {
        expect(path.basename(folder)).toMatch(/^gh-config-/);
        await expect(fs.access(folder)).rejects.toThrow("ENOENT");
      }
    });

    it("leaves a token the command was given in place", async () => {
      await connection(gh);

      expect((await run("GH_TOKEN=mine gh print")).stdout).toBe("mine\n");
    });
  },
);

describe.runIf(process.platform === "darwin" && seatbeltAvailable())(
  "a command line that needs the keychain",
  () => {
    const keychain = () => path.join(home, "Library", "Keychains", "login");
    const settings = () => path.join(home, ".config", "stripe", "config.toml");

    // The sandbox starts only the program's own file, so the stand-in has to
    // be a program rather than a script with an interpreter: a copy of Node.
    beforeEach(async () => {
      for (const file of [keychain(), settings()]) {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, "old");
      }
      await fs.copyFile(
        process.execPath,
        path.join(binDir, "stripe"),
        fs.constants.COPYFILE_FICLONE,
      );
      await fs.chmod(path.join(binDir, "stripe"), 0o755);
    });

    /** Runs the stand-in with a line of JavaScript, which prints what it returns. */
    const stripeRuns = (body: string) =>
      run(
        `stripe -e 'const fs = require("node:fs"); console.log((() => { try { ${body} } catch (error) { return error.code; } })())'`,
      );

    it("reads the keychain and saves a renewed sign-in to it and its own folder", async () => {
      await connection(stripe);
      const result = await stripeRuns(
        `const was = fs.readFileSync("${keychain()}", "utf8"); for (const file of ["${keychain()}", "${settings()}"]) fs.writeFileSync(file, "new"); return was`,
      );

      expect(result).toMatchObject({ exitCode: 0, stdout: "old\n" });
      expect(await fs.readFile(keychain(), "utf8")).toBe("new");
      expect(await fs.readFile(settings(), "utf8")).toBe("new");
    });

    it("starts no other program with the keychain open", async () => {
      await connection(stripe);
      const result = await stripeRuns(
        `return require("node:child_process").execFileSync("/bin/echo", ["started"], { encoding: "utf8" })`,
      );

      expect(result.stdout).toBe("EPERM\n");
    });

    it("takes none of the shell's variables", async () => {
      await connection(stripe);
      const result = await run(
        `export DYLD_INSERT_LIBRARIES=/nope NODE_OPTIONS=--nope PAGER=/bin/echo; stripe -e 'console.log(process.env.PAGER)'`,
      );

      expect(result).toMatchObject({ exitCode: 0, stdout: "undefined\n" });
    });

    it("keeps the keychain closed to the next command", async () => {
      await connection(stripe);
      const result = await run(`stripe -e 1; cat "${keychain()}"`);

      expect(result.exitCode).not.toBe(0);
      expect(result.stdout).toBe("");
    });
  },
);

describe.skipIf(process.platform === "win32")(
  "connecting a command line",
  () => {
    const status = async () =>
      (await services.apps.connections.get(gh.slug))?.status;

    it("says who is signed in", async () => {
      expect(await commandStanding(gh)).toEqual({
        account: "sam",
        kind: "signed-in",
      });
    });

    it("says a command that prints no token is signed out", async () => {
      await fs.writeFile(path.join(binDir, "gh"), "#!/bin/sh\nexit 1\n");

      expect(await commandStanding(gh)).toEqual({ kind: "signed-out" });
    });

    it("connects only once the person allowed it, however ready it is", async () => {
      await setUpCommand(gh);
      const { manifestHash, slug } = (await loadApp(gh.slug))._unsafeUnwrap();

      expect(
        (
          await runAppTest({
            apps: services.apps,
            personData: {},
            signal: AbortSignal.timeout(30_000),
            slug,
          })
        ).passed,
      ).toBe(false);
      expect(await status()).toBe("needs-approval");

      await services.apps.connections.change(slug, () => ({
        approvedManifestHash: manifestHash,
        status: "needs-approval",
        updatedAt: Date.now(),
      }));
      expect(
        (
          await runAppTest({
            apps: services.apps,
            personData: {},
            signal: AbortSignal.timeout(30_000),
            slug,
          })
        ).passed,
      ).toBe(true);
      expect(await status()).toBe("connected");
    });
  },
);
