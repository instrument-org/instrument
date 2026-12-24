import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { MountedFolder } from "../schemas/mounted-folder";
import { AbsolutePathSchema, ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import {
  createMockChatConfigForDir,
  knowChat,
} from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { shellPath } from "./workspace-fs-layout";

/**
 * Guards the lost files part of the local patch to just-bash: `mv`, `cp`, `rm`
 * and a glob ending in `/` either do what bash does to the person's files or say they
 * did not. Without it each of these commands exits 0 with files gone.
 */
let tmpDir: string;
let docs: string;
let chatId: ChatId;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    folders: {
      Docs: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("docs-id"),
        path: AbsolutePathSchema.parse(docs),
      },
    },
    sessionId: StoreId.newSessionId(),
  });
  const { exitCode, stderr, stdout } = await bash.exec(
    `cd "$DOCS" && ${command}`,
    { env: { DOCS: shellPath(docs) }, signal: AbortSignal.timeout(30_000) },
  );
  return { exitCode, files: await filesIn(docs), stderr, stdout };
}

/** Every file under a folder with its text, the paths spelled with `/`. */
async function filesIn(root: string): Promise<Record<string, string>> {
  const names = (await fs.readdir(root, { recursive: true })).toSorted();
  const files: Record<string, string> = {};
  for (const name of names) {
    const at = path.join(root, name);
    if ((await fs.stat(at)).isFile()) {
      files[name.replaceAll(path.sep, "/")] = await fs.readFile(at, "utf8");
    }
  }
  return files;
}

async function put(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(docs, name)), { recursive: true });
    await fs.writeFile(path.join(docs, name), text);
  }
}

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "lost-files-")),
  );
  docs = path.join(tmpDir, "Docs");
  const chatRoot = path.join(tmpDir, "chats", "test");
  await fs.mkdir(docs);
  await fs.mkdir(chatRoot, { recursive: true });
  chatId = createMockChatConfigForDir(ChatDirSchema.parse(chatRoot));
  knowChat(chatId);
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("a folder that is not there", () => {
  it.each(["mv", "cp"])("%s refuses each file sent into it", async (name) => {
    const before = { "feb.pdf": "FEB", "jan.pdf": "JAN" };
    await put(before);
    const result = await run(
      `for f in *.pdf; do ${name} "$f" Invoices/ || failed=1; done; [ -z "$failed" ]`,
    );
    expect(result.files).toEqual(before);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Not a directory");
  });

  it("still renames a folder to a name written with a slash", async () => {
    await put({ "old/a.txt": "A" });
    const result = await run("mv old/ new/");
    expect(result.files).toEqual({ "new/a.txt": "A" });
    expect(result.exitCode).toBe(0);
  });
});

it.each(["mv", "cp"])(
  "%s keeps both of two files with one name sent to one folder",
  async (name) => {
    await put({
      "all/keep.txt": "K",
      "feb/invoice.pdf": "FEB",
      "jan/invoice.pdf": "JAN",
    });
    const result = await run(
      `${name} jan/invoice.pdf feb/invoice.pdf all/ && rm -rf jan feb`,
    );
    expect(result.files["all/invoice.pdf"]).toBe("JAN");
    expect(result.files["feb/invoice.pdf"]).toBe("FEB");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("will not overwrite just-created");
  },
);

it("*/ names only folders", async () => {
  await put({ "cache/x": "x", "taxes.xlsx": "TAXES" });
  const result = await run(`ls -d */; for d in */; do rm -rf "$d"; done`);
  expect(result.stdout).toBe("cache/\n");
  expect(result.files).toEqual({ "taxes.xlsx": "TAXES" });
});

it("cp -rn into a folder already there adds what it lacks", async () => {
  await put({ "library/a.txt": "OLD", "new/a.txt": "A", "new/sub/b.txt": "B" });
  const result = await run("cp -rn new/. library/ && rm -rf new");
  expect(result.files).toEqual({
    "library/a.txt": "OLD",
    "library/sub/b.txt": "B",
  });
});

// Windows ignores a folder's mode bits, and root ignores them everywhere.
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "rm -rf fails over a folder it could not empty",
  async () => {
    await put({ "locked/a.txt": "A" });
    await fs.chmod(path.join(docs, "locked"), 0o555);
    const result = await run("rm -rf locked && echo deleted");
    await fs.chmod(path.join(docs, "locked"), 0o755);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.files).toEqual({ "locked/a.txt": "A" });
  },
);

it("sed -i leaves a file that is not UTF-8 as it was, and edits one that is", async () => {
  const clients = Buffer.from(
    "name,city\r\nZoë,Köln\r\nJosé,Rome\r\n",
    "latin1",
  );
  await fs.writeFile(path.join(docs, "clients.csv"), clients);
  await put({ "notes.txt": "Zoë in Rome\n" });

  const refused = await run("sed -i 's/Rome/Bonn/' clients.csv");
  expect(refused.exitCode).toBe(1);
  expect(refused.stderr).toContain("clients.csv: not edited: it is not UTF-8");
  expect(await fs.readFile(path.join(docs, "clients.csv"))).toEqual(clients);

  const edited = await run("sed -i 's/Rome/Bonn/' notes.txt");
  expect(edited.files["notes.txt"]).toBe("Zoë in Bonn\n");
});

// Guards the empty operands part of the same patch.
it.each(['rm -rf "$unset"', "rm -rf .", 'mv "$unset" sub'])(
  "%s leaves the folder the shell is in",
  async (command) => {
    const files = { "a.txt": "A", "sub/b.txt": "B" };
    await put(files);
    expect((await run(command)).files).toEqual(files);
  },
);

// Guards the heredoc text part of the same patch.
it("writes a here-document's quotes and backslashes as they are", async () => {
  const script = `row['name'] in ["a", 'b'] \\* x=~/y $'a'\n`;
  const { files } = await run(`cat > a.py <<EOF\n${script}EOF`);
  expect(files["a.py"]).toBe(script);
});

// Guards the yq in place part of the same patch.
it("yq -i changes only what was asked, or refuses", async () => {
  const text = `# the shop\nid: 01234 # as printed\nopen: "yes"\nn: 1\n`;
  await put({ "a.yaml": text });
  expect((await run(`yq -i '.n = 2' a.yaml`)).files).toEqual({
    "a.yaml": text.replace("n: 1", "n: 2"),
  });
  const refused = await run(`yq -i 'del(.id) | keys' a.yaml`);
  expect(refused.exitCode).not.toBe(0);
  expect(refused.stderr).toContain("would drop the file's comments");
  expect(refused.files["a.yaml"]).toBe(text.replace("n: 1", "n: 2"));
});
