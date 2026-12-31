import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  hearSeatbeltRefusals,
  seatbeltAvailable,
  settleCommand,
} from "./native-sandbox";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { CommandRuns, withCommandRuns } from "./shell-commands/command-runs";
import { grantApp } from "./permissions/apps";
import { updatePermissionSettings } from "./permissions/rules";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Whether Seatbelt holds programs here and its reports can be read, which
 * the log allows an administrator's account, as a CI runner's is.
 */
const heardHere =
  process.platform === "darwin" &&
  seatbeltAvailable() &&
  (await hearSeatbeltRefusals(settleCommand));

const model = createMockAIGatewayModel();
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let asked: string;
let chatId: ChatId;
let services: WorkspaceServices;

/**
 * A program that reads a file in a folder that asks first, and reports a
 * failure in its own words, which name neither the refusal nor what to ask
 * for, as wrangler's "Could not read file: <path>" does; `named` says
 * whether those words include the path.
 */
function readInAsked(exitCode: number, { named }: { named: boolean }) {
  const file = settingsFile();
  const said = named ? `Could not read file: ${file}` : "Could not read file";
  return `node -e 'try { require("fs").readFileSync(${JSON.stringify(file)}) } catch { console.error(${JSON.stringify(said)}); process.exit(${exitCode}) }'`;
}

const settingsFile = () => path.join(asked, ".tool", "config.toml");

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "program-refusals-")),
  );
  const chatRoot = path.join(tmpDir, "chats", "test");
  asked = path.join(tmpDir, "Preferences");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.mkdir(path.join(asked, ".tool"), { recursive: true });
  await fs.writeFile(path.join(asked, ".tool", "config.toml"), "key = 1\n");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model,
    },
  ));
  // The rules live in the workspace's machine folder, which the mock chats
  // share across test files, so this file keeps a workspace of its own.
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level: "ask",
        path: AbsolutePathSchema.parse(asked),
      },
    ],
  }));
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.runIf(heardHere)("a native program Seatbelt refused", () => {
  async function run(command: string) {
    const bash = await createBashEnv({ chatId, services, sessionId });
    return withCommandRuns(new CommandRuns(), () =>
      bash.exec(command, { signal: AbortSignal.timeout(30_000) }),
    );
  }

  const told = () =>
    `${JSON.stringify(settingsFile())} needs the person's yes. If the work needs it, ask for`;

  it("is told what to ask for when its error names the path", async () => {
    const result = await run(readInAsked(1, { named: true }));

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(told());
  });

  // Heard from the system log alone, which drops a report now and then when
  // the computer is busy logging.
  it(
    "is told what to ask for when its error names nothing",
    { retry: 2 },
    async () => {
      const result = await run(readInAsked(1, { named: false }));

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(told());
    },
  );

  it("is told what to ask for when the script went on and ended well", async () => {
    const result = await run(`${readInAsked(1, { named: true })}; echo done`);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("done");
    expect(result.stderr).toContain(told());
  });

  // The log alone has the path here, as above.
  it(
    "is told what to ask for when a redirect dropped its error",
    { retry: 2 },
    async () => {
      const result = await run(
        `${readInAsked(1, { named: false })} 2>/dev/null; echo done`,
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain(told());
    },
  );

  it("is told nothing of what another program got past", async () => {
    const result = await run(
      `${readInAsked(0, { named: false })}; tar -tf missing.tar; echo done`,
    );

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain("missing.tar");
    expect(result.stderr).not.toContain("needs the person's yes");
  });

  // The log alone has the refusal here, as above.
  it(
    "is told what to ask for when a script around it ended well",
    { retry: 2 },
    async () => {
      const result = await run(
        `node -e 'const { stderr } = require("child_process").spawnSync("/bin/sh", ["-c", process.argv[1]], { encoding: "utf8" }); console.log(stderr)' ${JSON.stringify(`cat ${settingsFile()}`)}`,
      );

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(settingsFile());
      expect(result.stderr).toContain(told());
    },
  );

  it("is told nothing when it got past the refusal", async () => {
    const result = await run(readInAsked(0, { named: false }));

    expect(result.exitCode).toBe(0);
    expect(result.stderr).not.toContain("needs the person's yes");
  });

  // `defaults import` ends with 0 though its change was refused, so only the
  // log knows. The domain is made up and deleted after each test.
  describe("changing a preference", () => {
    const DOMAIN = `com.example.refused-${process.pid}`;
    const NOTE =
      "This Mac's settings were not changed: using System Settings needs the person's yes. If the work needs it, ask for System Settings with ask_permission.";
    const importing = `printf '%s' '<plist version="1.0"><dict><key>a</key><string>b</string></dict></plist>' | /usr/bin/defaults import ${DOMAIN} -`;

    afterEach(async () => {
      await execa("/usr/bin/defaults", ["delete", DOMAIN], { reject: false });
    });

    it(
      "is told to ask for System Settings, however the program ended",
      { retry: 2 },
      async () => {
        const written = await run(`/usr/bin/defaults write ${DOMAIN} a b`);
        expect(written.exitCode).not.toBe(0);
        expect(written.stderr).toContain(NOTE);

        expect((await run(importing)).stderr).toContain(NOTE);
        const read = await run(`/usr/bin/defaults read ${DOMAIN} a`);
        expect(read.exitCode).not.toBe(0);
      },
    );

    it("changes it once the chat may use System Settings", async () => {
      await grantApp(chatId, "com.apple.systempreferences");
      const result = await run(
        `/usr/bin/defaults write ${DOMAIN} a b && /usr/bin/defaults read ${DOMAIN} a`,
      );
      expect(result.stdout).toBe("b\n");
      expect(result.stderr).toBe("");
    });
  });
});
