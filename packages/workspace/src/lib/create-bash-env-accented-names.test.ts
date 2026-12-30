import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { MountedFolder } from "../schemas/mounted-folder";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A Mac finds a file by its accented name composed (NFC, "é") or decomposed
 * (NFD, "e" and a combining accent), whichever is on the disk. Files from
 * older Macs and archives have the second, and a model types the first.
 */
const NFC = "caf\u00E9";
const NFD = "cafe\u0301";

let base: string;
let docs: string;
let chatId: ChatId;
let services: WorkspaceServices;

beforeEach(async () => {
  base = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "accented-names-")),
  );
  docs = path.join(base, "Docs");
  await fs.mkdir(path.join(docs, NFD), { recursive: true });
  await fs.writeFile(path.join(docs, `${NFD}.txt`), "needle\n");
  await fs.writeFile(path.join(docs, NFD, "note.txt"), "needle\n");
  await fs.writeFile(path.join(base, "secret.txt"), "secret\n");
  const chatRoot = path.join(base, "tasks", "test");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    { model: createMockAIGatewayModel() },
  ));
});

afterEach(async () => {
  await fs.rm(base, { force: true, recursive: true });
});

async function run(command: string, granted: string) {
  const bash = await createBashEnv({
    chatId,
    folders: {
      Granted: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("granted-id"),
        path: ChatDirSchema.parse(granted),
      },
    },
    services,
    sessionId: StoreId.newSessionId(),
  });
  const { exitCode, stderr, stdout } = await bash.exec(command, {
    signal: AbortSignal.timeout(30_000),
  });
  return { exitCode, stderr, stdout: stdout.normalize("NFC") };
}

const ok = (stdout: string) => ({ exitCode: 0, stderr: "", stdout });

describe.runIf(process.platform === "darwin")(
  "a decomposed name asked for composed",
  () => {
    it.each([
      ["cat", `cat ${NFC}.txt`, "needle\n"],
      ["ls", `ls ${NFC}.txt`, `${NFC}.txt\n`],
      ["a glob", `cat ${NFC}*.txt`, "needle\n"],
      ["rg", `rg -N --no-filename needle ${NFC}.txt`, "needle\n"],
      ["a program", `/bin/cat ${NFC}.txt`, "needle\n"],
      ["a folder on the way", `cat ${NFC}/note.txt`, "needle\n"],
      ["a glob in a folder", `cat ${NFC}/*.txt`, "needle\n"],
      ["cd", `cd ${NFC} && cat note.txt`, "needle\n"],
      ["a write over it", `echo new > ${NFC}.txt && cat ${NFC}.txt`, "new\n"],
      ["a new file", `echo new > ${NFC}/b.txt && cat ${NFC}/b.txt`, "new\n"],
      ["cp", `cp ${NFC}.txt copy.txt && cat copy.txt`, "needle\n"],
      ["cp -R", `cp -R ${NFC} copy && cat copy/note.txt`, "needle\n"],
      ["mv", `mv ${NFC}.txt moved.txt && cat moved.txt`, "needle\n"],
      [
        "mv into it",
        `mv ${NFC}.txt ${NFC}/ && ls ${NFC}`,
        `${NFC}.txt\nnote.txt\n`,
      ],
      ["rm", `rm ${NFC}.txt && ls`, `${NFC}\n`],
    ])("answers %s", async (_label, command, stdout) => {
      expect(await run(`cd '${docs}' && ${command}`, docs)).toEqual(ok(stdout));
    });

    it("writes over the file and leaves its name as it was", async () => {
      await run(`echo new > '${docs}/${NFC}.txt'`, docs);
      expect((await fs.readdir(docs)).toSorted()).toEqual([NFD, `${NFD}.txt`]);
      expect(await fs.readFile(path.join(docs, `${NFD}.txt`), "utf8")).toBe(
        "new\n",
      );
    });

    it.each([
      ["a link by its other spelling", `cat li\u00E9n`],
      ["a link past an accented folder", `cat ${NFC}/link`],
      ["a write through a link", `echo no > ${NFC}/link`],
    ])("refuses %s", async (_label, command) => {
      const secret = path.join(base, "secret.txt");
      await fs.symlink(secret, path.join(docs, "lie\u0301n"));
      await fs.symlink(secret, path.join(docs, NFD, "link"));
      const result = await run(`cd '${docs}' && ${command}`, docs);
      expect(result.exitCode).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(await fs.readFile(secret, "utf8")).toBe("secret\n");
    });
  },
);

describe.runIf(process.platform === "darwin").each([
  { asked: NFC, granted: NFD, label: "decomposed, asked for composed" },
  { asked: NFD, granted: NFC, label: "composed, asked for decomposed" },
])("a folder granted $label", ({ asked, granted }) => {
  it.each([
    ["cat", (at: string) => `cat '${at}/note.txt'`, "needle\n"],
    ["ls", (at: string) => `ls '${at}'`, "note.txt\n"],
    [
      "ls of the folder above",
      (at: string) => `ls '${path.dirname(at)}'`,
      `${NFC}\n${NFC}.txt\n`,
    ],
    ["cd", (at: string) => `cd '${at}' && cat note.txt`, "needle\n"],
    [
      "a program in it",
      (at: string) => `cd '${at}' && /bin/cat note.txt`,
      "needle\n",
    ],
    ["rg", (at: string) => `rg -N --no-filename needle '${at}'`, "needle\n"],
    ["grep", (at: string) => `grep -h needle '${at}/note.txt'`, "needle\n"],
    [
      "find",
      (at: string) => `cd '${at}' && find . -name '*.txt'`,
      "./note.txt\n",
    ],
    ["du", (at: string) => `du -a '${at}' | wc -l | tr -d ' '`, "2\n"],
    [
      "a write",
      (at: string) => `echo new > '${at}/b.txt' && cat '${at}/b.txt'`,
      "new\n",
    ],
    [
      "a program's write",
      (at: string) =>
        `/bin/cp '${at}/note.txt' '${at}/b.txt' && cat '${at}/b.txt'`,
      "needle\n",
    ],
    [
      "mv",
      (at: string) => `mv '${at}/note.txt' '${at}/b.txt' && cat '${at}/b.txt'`,
      "needle\n",
    ],
    [
      "cp",
      (at: string) => `cp '${at}/note.txt' '${at}/b.txt' && cat '${at}/b.txt'`,
      "needle\n",
    ],
  ])("answers %s", async (_label, command, stdout) => {
    expect(
      await run(command(path.join(docs, asked)), path.join(docs, granted)),
    ).toEqual(ok(stdout));
  });
});
