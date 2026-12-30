import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the local patch to just-bash's `stat`, carried until the upstream fix
 * is released: every `-c` directive it did not implement came back as its own
 * source text at exit 0, so `stat -c '%Y'` printed `%Y` and the agent read that
 * as output. The whole timestamp family was in that set, which is the half of
 * the command an agent asking about a file actually wants.
 */
const model = createMockAIGatewayModel();
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({ services, sessionId, chatId });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "stat-directives-"));
  const chatRoot = path.join(tmpDir, "tasks", "test");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.writeFile(path.join(chatRoot, "work", "note.md"), "# notes\n");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model,
    },
  ));
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("stat -c format directives", () => {
  it("reports the modification time the default output shows", async () => {
    const epoch = await run("stat -c '%Y' work/note.md");
    const plain = await run("stat work/note.md");

    expect(epoch.stdout).toMatch(/^\d+\n$/);
    expect(epoch.exitCode).toBe(0);
    const modify = /Modify: (\S+)\n/.exec(plain.stdout)?.[1];
    expect(Math.floor(new Date(modify ?? "").getTime() / 1000)).toBe(
      Number(epoch.stdout.trim()),
    );
  });

  it("renders %y as a wall clock with an offset", async () => {
    const result = await run("stat -c '%y' work/note.md");

    expect(result.stdout).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{9} [+-]\d{4}\n$/,
    );
    expect(result.exitCode).toBe(0);
  });

  it("shows the timestamp in $TZ", async () => {
    const result = await run(
      "export TZ=America/New_York && stat -c '%y' work/note.md",
    );

    expect(result.stdout).toMatch(/ -0[45]00\n$/);
    expect(result.exitCode).toBe(0);
  });

  it("prints the mode, a literal percent, and ? for the rest", async () => {
    const result = await run(
      "stat -c 'mode=%a raw=%f pct=%% unknown=%q pad=[%6s]' work/note.md",
    );
    // The mode the disk reports: 644 under the usual umask, and on Windows,
    // which keeps no permission bits, 666 for any file that can be written.
    const { mode } = await fs.stat(
      path.join(tmpDir, "tasks", "test", "work", "note.md"),
    );

    expect(result.stdout).toBe(
      `mode=${(mode & 0o777).toString(8)} raw=${mode.toString(16)} pct=% unknown=? pad=[     8]\n`,
    );
    expect(result.exitCode).toBe(0);
  });

  it("leaves the timestamps it does not record unanswered", async () => {
    const result = await run(
      "stat -c '[%x] [%X] [%z] [%Z] [%w] [%W]' work/note.md",
    );

    expect(result.stdout).toBe("[?] [?] [?] [?] [-] [0]\n");
    expect(result.exitCode).toBe(0);
  });
});

describe.skipIf(process.platform === "win32")("ls -l", () => {
  it("shows a real file's mode, owner, size and time", async () => {
    const note = path.join(tmpDir, "tasks", "test", "work", "note.md");
    const old = new Date(2020, 0, 2, 12, 30);
    await fs.chmod(note, 0o750);
    await fs.utimes(note, old, old);

    const result = await run("ls -l work/note.md");

    expect(result.stdout).toMatch(
      new RegExp(
        `^-rwxr-x--- 1 ${os.userInfo().username} \\S+ +8 Jan  2  2020 work/note\\.md\\n$`,
      ),
    );
  });
});
