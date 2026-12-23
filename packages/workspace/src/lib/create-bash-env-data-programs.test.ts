import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { createBashEnv } from "./create-bash-env";
import { nativeTextRoutes, routeProgram } from "./shell-commands/native-text";
import { shellPath } from "./workspace-fs-layout";

/** `jq`, `sqlite3` and `curl` as the real programs, held to the chat's rules. */

const program = (name: string) => {
  const route = nativeTextRoutes().find((each) => each.name === name);
  return route && routeProgram(route);
};

let tmpDir: string;
/** Outside every folder the chat reaches: read on macOS and Linux, never written. */
let outside: string;
let chatId: ChatId;
let server: http.Server;
let url: string;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    sessionId: StoreId.newSessionId(),
  });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "bash-data-programs-")),
  );
  outside = path.join(tmpDir, "Outside files");
  await fs.mkdir(outside);
  const chatRoot = path.join(tmpDir, "chats", "data-programs");
  await fs.mkdir(chatRoot, { recursive: true });
  chatId = createMockChatConfigForDir(ChatDirSchema.parse(chatRoot));
  server = http.createServer((req, res) => {
    res.statusCode = req.url === "/missing" ? 404 : 200;
    if (req.method === "POST") {
      req.pipe(res);
    } else {
      res.end(req.url);
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  url = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await removeChatsDir(tmpDir);
});

describe.skipIf(program("jq") === undefined)("jq", () => {
  // The builtin leaves every other match and says nothing.
  it("deletes every match", async () => {
    const result = await run(
      "echo '[1,2,3,4]' | jq -c 'del(.[] | select(. > 1))'",
    );
    expect(result).toMatchObject({ stderr: "", stdout: "[1]\n" });
  });

  it("prints a Windows path in the data as it is", async () => {
    const result = await run(
      `echo '{"path":"C:\\\\x"}' > a.json; jq -c . a.json`,
    );
    expect(result).toMatchObject({
      stderr: "",
      stdout: '{"path":"C:\\\\x"}\n',
    });
  });
});

describe.skipIf(program("sqlite3") === undefined)("sqlite3", () => {
  const shown = (name: string) =>
    JSON.stringify(shellPath(path.join(outside, name)));
  const make = (name: string, mode: string) => {
    execFileSync(program("sqlite3") ?? "", [
      path.join(outside, name),
      `pragma journal_mode=${mode}; create table t(a); insert into t values(1);`,
    ]);
  };

  it("runs dot commands on a database of its own", async () => {
    const result = await run("sqlite3 own.db 'create table t(a)' .tables");
    expect(result).toMatchObject({ stderr: "", stdout: "t\n" });
  });

  // On Windows a chat reads nothing outside its folders.
  it.skipIf(process.platform === "win32").each(["delete", "wal"])(
    "reads one where it may only read, journal mode %s, and says why it can't write",
    async (mode) => {
      const name = `${mode}.db`;
      make(name, mode);
      const read = await run(`sqlite3 ${shown(name)} 'select count(*) from t'`);
      expect(read).toMatchObject({ stderr: "", stdout: "1\n" });
      const written = await run(
        `sqlite3 ${shown(name)} 'insert into t values(2)'`,
      );
      expect(written.exitCode).not.toBe(0);
      expect(written.stderr).toContain("readonly database");
      expect(written.stderr).toContain("needs the person's yes");
    },
  );
});

describe.skipIf(program("curl") === undefined)("curl", () => {
  it("fetches every URL, with no progress meter", async () => {
    const result = await run(`curl ${url}/a ${url}/b`);
    expect(result).toMatchObject({ stderr: "", stdout: "/a/b" });
  });

  // On Windows the shell spells the folder its own way (`/c/...`), and curl
  // reads a path joined to an option or after `@` itself.
  it("reads and writes files named inside its options by their full path", async () => {
    const file = "$PWD/data";
    const result = await run(
      [
        `printf '"sent"' > "${file}.in"`,
        `curl -d @"${file}.in" -o "${file}.out" ${url}/`,
        `jq -r . "${file}.out"`,
        `curl -F f=@"${file}.in" "-o${file}.form" ${url}/`,
        `grep -c sent "${file}.form"`,
        `curl "file://${file}.in"`,
        `rm "${file}.in" "${file}.out" "${file}.form"`,
      ].join(" && "),
    );
    expect(result).toMatchObject({ stderr: "", stdout: 'sent\n1\n"sent"' });
  });

  it("says why a connection failed", async () => {
    const result = await run("curl http://127.0.0.1:1/");
    expect(result.exitCode).toBe(7);
    expect(result.stderr).toMatch(/^curl: \(7\) /);
  });

  it("refuses to write where the chat may only read", async () => {
    const target = path.join(outside, "page.html");
    const result = await run(
      `curl -o ${JSON.stringify(shellPath(target))} ${url}/a`,
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("Permission denied");
    await expect(fs.stat(target)).rejects.toThrow("ENOENT");
  });
});
