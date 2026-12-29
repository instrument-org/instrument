import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { createBashEnv } from "./create-bash-env";
import { nativeTextRoutes, routeProgram } from "./shell-commands/native-text";
import { workDir } from "./work-dir";
import { shellPath } from "./workspace-fs-layout";
import { type WorkspaceServices } from "./workspace-services";

/** `awk`, `jq`, `sqlite3` and `curl` as the real programs, held to the chat's rules. And `xan`, a builtin, over gzip and over cells that look like numbers and dates. */

const program = (name: string) => {
  const route = nativeTextRoutes().find((each) => each.name === name);
  return route && routeProgram(route);
};

let tmpDir: string;
/** Outside every folder the chat reaches: read on macOS and Linux, never written. */
let outside: string;
let chatId: ChatId;
let services: WorkspaceServices;
let server: http.Server;
let url: string;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    services,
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
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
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

describe.skipIf(program("awk") === undefined)("awk", () => {
  // Each of these the builtin answers wrong at exit 0, or cannot read.
  it.each<[string, string]>([
    [`printf 'a\\nb\\n\\nc\\n' | awk 'BEGIN{RS=""}END{print NR}'`, "2\n"],
    [`awk 'BEGIN{printf "%05.1f", 3.14159}'`, "003.1"],
    [`printf 'a/b\\n' | awk '/^[^/]*\\/b$/'`, "a/b\n"],
    [`printf 'x 7\\ny INFO\\n' | awk '{s+=$2}END{print s}'`, "7\n"],
    [`printf 'é\\n' | gawk '{print length($0)}'`, "1\n"],
  ])("%s", async (command, stdout) => {
    expect(await run(command)).toMatchObject({ stderr: "", stdout });
  });

  it("copies text that is not UTF-8 byte for byte", async () => {
    await run(`printf 'caf\\351,1\\r\\n' > in.csv; awk -F, 1 in.csv > out.csv`);
    const copy = await fs.readFile(path.join(workDir(chatId), "out.csv"));
    expect(copy.toString("latin1")).toBe("caf\xE9,1\r\n");
  });

  it("names a file with forward slashes", async () => {
    const file = path.join(tmpDir, "chats", "data-programs", "named.txt");
    await fs.writeFile(file, "a\n");
    const result = await run(
      `awk '{n = split(FILENAME, parts, "/"); print parts[n]}' '${shellPath(file)}'`,
    );
    expect(result).toMatchObject({ stderr: "", stdout: "named.txt\n" });
  });

  it("reads and writes files its program names", async () => {
    const result = await run(
      `printf 'a 1\\nb 2\\n' > in.txt; awk '{print $2 > ($1 ".out")}' in.txt; cat a.out b.out`,
    );
    expect(result).toMatchObject({ stderr: "", stdout: "1\n2\n" });
  });

  // On Windows a chat reads nothing outside its folders.
  it.skipIf(process.platform === "win32")(
    "says why it could not write where the chat may only read",
    async () => {
      const file = shellPath(path.join(outside, "awk.txt"));
      const result = await run(`awk 'BEGIN{print 1 > "${file}"}'`);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("cannot redirect to");
      expect(result.stderr).toContain("needs the person's yes");
    },
  );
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

// Guards the `xan gzip` and `xan cell text` parts of the local just-bash patch.
describe("xan", () => {
  const csv = "name,seats\nzoë,4\nbo,2\n";
  const write = (name: string, content: Uint8Array) =>
    fs.writeFile(path.join(tmpDir, "chats", "data-programs", name), content);
  const inFolder = (command: string) =>
    run(
      `cd '${shellPath(path.join(tmpDir, "chats", "data-programs"))}' && ${command}`,
    );

  // `headers` comes first: it covers loading gunzip from inside a script.
  it.each([
    ["xan headers t.csv.gz", "0   name\n1   seats\n"],
    ["xan select name misnamed.csv", "name\nzoë\nbo\n"],
    ["cat t.csv.gz | xan count", "2\n"],
    ["xan cat t.csv.gz misnamed.csv | xan count", "4\n"],
    ["xan fixlengths t.csv.gz", csv],
    ["xan from -f json t.json.gz", "a\n1\n"],
  ])("reads gzip: %s", async (command, stdout) => {
    await write("t.csv.gz", gzipSync(csv));
    await write("misnamed.csv", gzipSync(csv));
    await write("t.json.gz", gzipSync('[{"a":1}]'));
    expect(await inFolder(command)).toMatchObject({ stderr: "", stdout });
  });

  it("fails on a truncated file and on one that unpacks past the size limit", async () => {
    const packed = gzipSync(csv);
    // Ends where the size field would read as about 1.9 GB.
    const cut = Buffer.concat([packed.subarray(0, 20), Buffer.of(0x70)]);
    await write("cut.csv.gz", cut);
    const megabyte = gzipSync(Buffer.alloc(1024 * 1024, "1\n"));
    await write(
      "big.csv.gz",
      Buffer.concat(Array.from({ length: 257 }, () => megabyte)),
    );

    expect(await inFolder("xan count cut.csv.gz")).toMatchObject({
      exitCode: 1,
      stderr:
        "xan: cut.csv.gz: cannot unpack gzip data: unexpected end of file\n",
      stdout: "",
    });
    expect(await inFolder("xan count big.csv.gz")).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining("exceeds limit (268435456 bytes)"),
      stdout: "",
    });
  });

  // Each answers as the Rust xan does, `to json`'s leading zeros aside.
  const parcels = [
    "zip,kg,at,ref",
    "01234,9,2025-06-01T00:04:19-06:00,56.0",
    "1234,,2025-06-01T00:04:19Z,12345678901234567890",
    "01234,10,2025-06-01 00:04:19,TRUE",
    "00200,2.50,2025-05-31,null ",
    "",
  ].join("\n");
  it.each([
    ["xan head parcels.csv", parcels],
    ["xan cat parcels.csv", parcels],
    ["xan select zip parcels.csv | xan dedup", "zip\n01234\n1234\n00200\n"],
    ["xan dedup -s zip parcels.csv | xan count", "3\n"],
    [
      "xan filter 'zip == 1234' parcels.csv | xan select zip",
      "zip\n01234\n1234\n01234\n",
    ],
    ["xan filter 'ref > 100' parcels.csv | xan select zip", "zip\n1234\n"],
    [`xan filter 'zip eq "1234"' parcels.csv | xan count`, "1\n"],
    [
      `xan filter 'at ge "2025-06-01T00:04:19Z"' parcels.csv | xan count`,
      "1\n",
    ],
    [
      "xan map 'zip as z, kg * 2 as twice, len(zip) as n' parcels.csv | xan select z,twice,n | xan slice -l 1",
      "z,twice,n\n01234,18,5\n",
    ],
    [
      "xan sort -N -s kg parcels.csv | xan select kg,zip",
      "kg,zip\n,1234\n2.50,00200\n9,01234\n10,01234\n",
    ],
    ["xan top kg -l 2 parcels.csv | xan select kg", "kg\n10\n9\n"],
    [
      "xan groupby zip 'sum(kg) as kg, first(ref) as ref' parcels.csv",
      "zip,kg,ref\n01234,19,56.0\n1234,0,12345678901234567890\n00200,2.5,null \n",
    ],
    [
      "xan frequency -s zip parcels.csv",
      "field,value,count\nzip,01234,2\nzip,00200,1\nzip,1234,1\n",
    ],
    [
      "xan join zip parcels.csv zip places.csv | xan select zip,place",
      "zip,place\n1234,Oslo\n",
    ],
    [
      "xan pivot zip 'sum(kg)' -g at parcels.csv | xan headers -j",
      "at\n01234\n1234\n00200\n",
    ],
    [
      "xan stats -s at parcels.csv",
      "field,type,count,min,max,mean\nat,String,4,,,\n",
    ],
    [
      "xan slice -l 2 parcels.csv | xan to json | jq -c .[]",
      '{"zip":"01234","kg":9,"at":"2025-06-01T00:04:19-06:00","ref":"56.0"}\n' +
        '{"zip":"1234","kg":"","at":"2025-06-01T00:04:19Z","ref":"12345678901234567890"}\n',
    ],
  ])("keeps cells as written: %s", async (command, stdout) => {
    await write("parcels.csv", Buffer.from(parcels));
    await write("places.csv", Buffer.from("zip,place\n1234,Oslo\n"));
    expect(await inFolder(command)).toMatchObject({ stderr: "", stdout });
  });

  it("refuses to add up a cell that is not a number", async () => {
    await write("parcels.csv", Buffer.from(parcels));
    expect(await inFolder("xan agg 'sum(at)' parcels.csv")).toMatchObject({
      exitCode: 1,
      stderr: 'xan: sum(at): "2025-06-01T00:04:19-06:00" is not a number\n',
      stdout: "",
    });
  });
});
