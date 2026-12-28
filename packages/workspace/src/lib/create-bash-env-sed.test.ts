import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema, ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { useSystemTemp } from "../test/helpers/system-temp";
import { createBashEnv } from "./create-bash-env";
import { nativeTextRoutes } from "./shell-commands/native-text";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workDir } from "./work-dir";
import { shellPath } from "./workspace-fs-layout";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/** `sed` as GNU sed, which edits copies in the system's temp folder. */

let tmpDir: string;
/** Outside every folder the chat reaches: read on macOS and Linux, never written. */
let outside: string;
let chatId: ChatId;
let services: WorkspaceServices;
let restoreTemp: () => void;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    services,
    sessionId: StoreId.newSessionId(),
  });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

/** `find` and `xargs`, which the shell answers itself without them. */
const UUTILS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../apps/studio/resources/uutils",
);

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "bash-sed-")),
  );
  outside = path.join(tmpDir, "Outside files");
  const chatRoot = path.join(tmpDir, "chats", "sed");
  await fs.mkdir(outside);
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  usePlaces({
    uutilsDir: AbsolutePathSchema.parse(UUTILS_DIR),
  });
  restoreTemp = await useSystemTemp(path.join(tmpDir, "system-temp"));
});

afterAll(async () => {
  restoreTemp();
  const { uutilsDir: _, ...config } = getWorkspaceConfig();
  setWorkspaceConfig(config);
  await removeChatsDir(tmpDir);
});

const isGnu = nativeTextRoutes().some((route) => route.name === "sed");

describe.skipIf(!isGnu)("sed", () => {
  // Each of these the builtin answers wrong at exit 0, or refuses.
  it.each<[string, string]>([
    [
      `printf '## A\\none\\n## B\\n' | sed -n '/^## A/,/^## /p'`,
      "## A\none\n## B\n",
    ],
    [`echo x | sed 's/x/\\\\"/'`, '\\"\n'],
    [`printf 'foo\\nbar\\n' | sed -n '/foo\\|baz/p'`, "foo\n"],
    [`echo hé | sed -E 's/^.{2}$/two/'`, "two\n"],
  ])("%s", async (command, stdout) => {
    expect(await run(command)).toMatchObject({ stderr: "", stdout });
  });

  // `$PPID` of the shell sed's `e` runs is sed itself.
  it.skipIf(process.platform === "win32")(
    "leaves nothing beside a file it was killed editing",
    async () => {
      const result = await run(
        `mkdir killed; cd killed; echo a > k.txt; sed -i '1e kill -9 $PPID' k.txt; echo $?; ls -A`,
      );
      expect(result.stdout).toBe("137\nk.txt\n");
    },
  );

  it("edits in place in the spellings of macOS and GNU, bytes that are not UTF-8 kept", async () => {
    const result = await run(
      [
        `printf 'caf\\351 a\\r\\n' > a.txt`,
        `cp a.txt b.txt`,
        `sed -i '' 's/a\\r$/b\\r/' a.txt`,
        `sed -i .bak -e 's/ a/ c/' "$PWD/b.txt" a.txt`,
        `cat a.txt b.txt a.txt.bak b.txt.bak | od -An -c`,
      ].join(" && "),
    );
    expect(result.stderr).toBe("");
    expect(result.stdout.replaceAll(/\s+/g, "")).toBe(
      String.raw`caf351b\r\ncaf351c\r\ncaf351b\r\ncaf351a\r\n`,
    );
  });

  it("names the files it edits as the command did", async () => {
    const result = await run(
      `echo a > in.txt; sed -i -e F -e 'w /dev/stdout' in.txt missing.txt; cat in.txt`,
    );
    expect(result).toMatchObject({
      stderr: "sed: can't read missing.txt: No such file or directory\n",
      stdout: "a\nin.txt\na\n",
    });
  });

  it("names them so in what it prints too", async () => {
    const { stdout } = await run(
      `echo a > in.txt; sed --debug -i s/a/b/ in.txt | grep INPUT`,
    );
    expect(stdout).toBe("INPUT:   'in.txt' line 1\n");
  });

  it("refuses a backup in another folder, leaving the file", async () => {
    const result = await run(
      `echo a > in.txt; mkdir -p old; sed -iold/* s/a/b/ in.txt; cat in.txt`,
    );
    expect(result.stderr).toContain("cannot put its backups in another folder");
    expect(result.stdout).toBe("a\n");
  });

  it.skipIf(process.platform === "win32")(
    "edits the file behind a link and keeps its mode",
    async () => {
      await fs.mkdir(workDir(chatId), { recursive: true });
      await fs.symlink("run.sh", path.join(workDir(chatId), "link"));
      const result = await run(
        `echo a > run.sh; chmod 755 run.sh; sed -i s/a/b/ link; cat run.sh; readlink link; stat -c %a run.sh`,
      );
      expect(result).toMatchObject({
        stderr: "",
        stdout: "b\nrun.sh\n755\n",
      });
    },
  );

  it("is the same program where xargs and find start it", async () => {
    const result = await run(
      [
        `mkdir -p many; echo a > many/1.txt; echo a > many/2.txt`,
        `ls many/*.txt | xargs sed -i '' 's/a/é b/'`,
        `find many -name '*.txt' -exec sed -i 's/ b\\|c/!/' {} +`,
        `find many -name '1.txt' | xargs awk '{print length($0)}'`,
        `cat many/*.txt`,
      ].join(" && "),
    );
    expect(result).toMatchObject({ stderr: "", stdout: "2\né!\né!\n" });
  });

  it("hands what it prints to the next program as it edits", async () => {
    const result = await run(
      `printf '1\\n2\\n' > n.txt; sed -i 'w /dev/stdout' n.txt | wc -l; sed -i 2d n.txt | cat; cat n.txt`,
    );
    expect(result.stdout.replaceAll(" ", "")).toBe("2\n1\n");
  });

  // On Windows a chat reads nothing outside its folders.
  it.skipIf(process.platform === "win32")(
    "says why it could not write where the chat may only read",
    async () => {
      const file = path.join(outside, "sed.txt");
      await fs.writeFile(file, "a\n");
      const shown = JSON.stringify(shellPath(file));
      for (const command of [
        `sed -i s/a/b/ ${shown}`,
        `echo b | sed 'w '${shown}`,
      ]) {
        const result = await run(command);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("needs the person's yes");
      }
      expect(await fs.readFile(file, "utf8")).toBe("a\n");
    },
  );
});
