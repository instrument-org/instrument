import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema, ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import {
  type CommandRun,
  CommandRuns,
  keptStderr,
  MAX_COMMAND_RUN_ROWS,
  runDispatched,
  withCommandRuns,
} from "./shell-commands/command-runs";
import { systemNote } from "../model-text/notes/system-note";
import { type WorkspaceServices } from "./workspace-services";
import { usePlaces } from "../test/helpers/use-places";

/**
 * What a bash call records as having answered each command
 * (`shell-commands/command-runs.ts`). The uutils binaries are the ones
 * Studio's postinstall vendors; a checkout without them skips the cases that
 * need them.
 */
const UUTILS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../apps/studio/resources/uutils",
);
const vendored = existsSync(
  path.join(
    UUTILS_DIR,
    process.platform === "win32" ? "coreutils.exe" : "coreutils",
  ),
);

const SCRIPT = [
  "sort a",
  "tr a b </dev/null",
  "cat a",
  "seq 3 | head -1",
  "xargs -P2 -n1 echo <<< 'x y'",
  "for i in 1 2 3; do wc -l a; done",
  "command -v sort",
].join("; ");

const sessionId = StoreId.newSessionId();
let tmpDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

function configure(config: { outside?: boolean; uutilsDir?: string }) {
  usePlaces({
    uutilsDir:
      config.uutilsDir === undefined
        ? undefined
        : AbsolutePathSchema.parse(config.uutilsDir),
    uutilsOutsideSandbox: config.outside,
  });
}

/**
 * The rows a script records, a program named by its file name alone and the
 * sandbox this platform holds it in as `<platform>`: Seatbelt on macOS,
 * bubblewrap on Linux, and none or MXC on Windows.
 */
async function runsOf(command: string) {
  const runs = new CommandRuns();
  const bash = await createBashEnv({ chatId, services, sessionId });
  const result = await withCommandRuns(runs, () =>
    bash.exec(command, { signal: AbortSignal.timeout(30_000) }),
  );
  expect(result.exitCode).toBe(0);
  return runs.rows().map((row) => ({
    ...row,
    ...(row.program === undefined
      ? {}
      : { program: path.basename(row.program, ".exe") }),
    ...(row.sandbox === undefined || row.sandbox === "skipped"
      ? {}
      : { sandbox: "<platform>" }),
  }));
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bash-command-runs-"));
  const chatRoot = path.join(tmpDir, "chats", "command-runs");
  await fs.mkdir(chatRoot, { recursive: true });
  await fs.writeFile(path.join(chatRoot, "a"), "b\na\n");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
});

afterAll(async () => {
  configure({});
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("command runs", () => {
  it.skipIf(!vendored)(
    "records what answered each command, once per distinct run",
    async () => {
      configure({ outside: false, uutilsDir: UUTILS_DIR });
      expect(await runsOf(SCRIPT)).toMatchInlineSnapshot(`
        [
          {
            "count": 1,
            "name": "sort",
            "program": "coreutils",
            "sandbox": "<platform>",
            "source": "bundled",
          },
          {
            "count": 1,
            "name": "tr",
            "source": "builtin",
          },
          {
            "count": 1,
            "name": "cat",
            "source": "builtin",
          },
          {
            "count": 1,
            "name": "seq",
            "program": "coreutils",
            "sandbox": "<platform>",
            "source": "bundled",
          },
          {
            "count": 1,
            "name": "head",
            "program": "coreutils",
            "sandbox": "<platform>",
            "source": "bundled",
          },
          {
            "count": 1,
            "name": "xargs",
            "reason": "builtin-args",
            "source": "builtin",
          },
          {
            "count": 3,
            "name": "wc",
            "program": "coreutils",
            "sandbox": "<platform>",
            "source": "bundled",
          },
        ]
      `);
    },
  );

  it.skipIf(!vendored)(
    "records a uutils call the reviewed rules run outside the sandbox as skipped",
    async () => {
      configure({ outside: true, uutilsDir: UUTILS_DIR });
      expect(await runsOf("sort a; seq 2 | head -1")).toMatchInlineSnapshot(`
        [
          {
            "count": 1,
            "name": "sort",
            "program": "coreutils",
            "sandbox": "skipped",
            "source": "bundled",
          },
          {
            "count": 1,
            "name": "seq",
            "program": "coreutils",
            "sandbox": "skipped",
            "source": "bundled",
          },
          {
            "count": 1,
            "name": "head",
            "program": "coreutils",
            "sandbox": "skipped",
            "source": "bundled",
          },
        ]
      `);
    },
  );

  it.skipIf(!vendored)(
    "records a failed stage behind a pipe, whatever hides its stderr",
    async () => {
      configure({ outside: false, uutilsDir: UUTILS_DIR });
      const rows = await runsOf("find ./missing 2>/dev/null | head -1");
      expect(rows.find((row) => row.name === "find")).toMatchObject({
        exitCode: 1,
        failed: 1,
        stderr: expect.stringContaining("./missing"),
      });
      expect(rows.find((row) => row.name === "head")).not.toHaveProperty(
        "failed",
      );
    },
  );

  it.skipIf(!vendored)(
    "keeps a failed run's stderr the same way, whatever the program is called",
    async () => {
      configure({ outside: false, uutilsDir: UUTILS_DIR });
      const rows = await runsOf(
        "sort ./missing 2>/dev/null; find ./missing -exec true ';' 2>/dev/null; true",
      );
      expect(rows).toEqual([
        expect.objectContaining({
          failed: 1,
          name: "sort",
          stderr: expect.stringContaining("missing"),
        }),
        expect.objectContaining({
          failed: 1,
          name: "find",
          stderr: expect.stringContaining("missing"),
        }),
      ]);
    },
  );

  it.skipIf(!vendored)(
    "does not count a producer cut off by its reader",
    async () => {
      configure({ outside: false, uutilsDir: UUTILS_DIR });
      const rows = await runsOf("seq 1000000 | head -1");
      expect(rows.flatMap((row) => (row.failed ? [row.name] : []))).toEqual([]);
    },
  );

  it("records just-bash's own commands as builtins without uutils", async () => {
    configure({});
    expect(await runsOf(SCRIPT)).toMatchInlineSnapshot(`
      [
        {
          "count": 1,
          "name": "sort",
          "source": "builtin",
        },
        {
          "count": 1,
          "name": "tr",
          "source": "builtin",
        },
        {
          "count": 1,
          "name": "cat",
          "source": "builtin",
        },
        {
          "count": 1,
          "name": "seq",
          "source": "builtin",
        },
        {
          "count": 1,
          "name": "head",
          "source": "builtin",
        },
        {
          "count": 1,
          "name": "xargs",
          "source": "builtin",
        },
        {
          "count": 3,
          "name": "wc",
          "source": "builtin",
        },
      ]
    `);
  });

  it.skipIf(process.platform === "win32")(
    "records the app's own commands and a program named by its path",
    async () => {
      configure({});
      const rows = await runsOf(
        "du -s . >/dev/null; which sort >/dev/null; env true; /bin/echo hi >/dev/null",
      );
      expect(rows).toMatchInlineSnapshot(`
        [
          {
            "count": 1,
            "name": "du",
            "source": "instrument",
          },
          {
            "count": 1,
            "name": "which",
            "source": "instrument",
          },
          {
            "count": 1,
            "name": "env",
            "source": "builtin",
          },
          {
            "count": 1,
            "name": "/bin/echo",
            "program": "echo",
            "sandbox": "<platform>",
            "source": "path",
          },
        ]
      `);
    },
  );
});

it.each([
  ["instrument nosuch", 'unknown command "nosuch".'],
  ["documents search --nope kite", "unknown option --nope"],
  ["office nosuch", "unknown subcommand nosuch"],
])(
  "records what `%s` said went wrong apart from its usage",
  async (command, error) => {
    const rows = await runsOf(`${command} 2>/dev/null; true`);
    expect(rows).toEqual([expect.objectContaining({ error, failed: 1 })]);
  },
);

describe("keptStderr", () => {
  it("keeps whole lines of a long one's start and end", () => {
    const line = (index: number) => `line ${index} ${"x".repeat(50)}`;
    const lines = Array.from({ length: 100 }, (_, index) => line(index));
    const kept = keptStderr(`\n${lines.join("\n")}\n`).split("\n");
    expect(kept.filter((each) => each !== "…")).toEqual([
      ...lines.slice(0, 3),
      ...lines.slice(-5),
    ]);
  });

  it("stays bounded for one long line", () => {
    expect(keptStderr("x".repeat(100_000)).length).toBeLessThan(510);
  });

  it.each([
    [
      "its own words, without the note the app adds after them",
      `No package.json here\n${systemNote`The -g flag was left out.`}\n`,
      "No package.json here",
    ],
    [
      "the note's words, where it said nothing else",
      `${systemNote`Links are refused here.`}\n`,
      "Links are refused here.",
    ],
  ])("records of a failed run %s", async (_what, stderr, kept) => {
    const runs = new CommandRuns();
    await withCommandRuns(runs, () =>
      runDispatched("pnpm", "bundled", () =>
        Promise.resolve({ exitCode: 1, stderr, stdout: "" }),
      ),
    );
    expect(runs.rows()).toMatchObject([{ stderr: kept }]);
  });
});

describe("CommandRuns", () => {
  it("keeps at most the cap of distinct rows, counting the ones it has", () => {
    const runs = new CommandRuns();
    for (let i = 0; i < MAX_COMMAND_RUN_ROWS + 5; i++) {
      runs.record({ name: `c${i}`, source: "builtin" });
    }
    runs.record({ name: "c0", source: "builtin" });
    const rows = runs.rows();
    expect(rows).toHaveLength(MAX_COMMAND_RUN_ROWS);
    expect(rows[0]).toEqual({ count: 2, name: "c0", source: "builtin" });
  });

  it("merges the worker's rows with this thread's", () => {
    const runs = new CommandRuns();
    runs.record({ name: "jobs", source: "instrument" });
    const remote: CommandRun[] = [
      { count: 3, name: "cat", source: "builtin" },
      { count: 1, name: "jobs", source: "instrument" },
    ];
    runs.setRemote(remote, []);
    expect(runs.rows()).toEqual([
      { count: 3, name: "cat", source: "builtin" },
      { count: 2, name: "jobs", source: "instrument" },
    ]);
  });

  it("merges failures with the worker's, the latest status winning", () => {
    const find = { name: "find", source: "bundled" } as const;
    const runs = new CommandRuns();
    runs.record(find);
    runs.record(find);
    runs.recordFailure(find, 2, "no such file");
    runs.setRemote(
      [{ ...find, count: 1, exitCode: 1, failed: 1, stderr: "denied" }],
      [],
    );
    expect(runs.rows()).toEqual([
      { ...find, count: 3, exitCode: 2, failed: 2, stderr: "no such file" },
    ]);
  });

  it("drops a row's stderr when its latest failure kept none", () => {
    const find = { name: "find", source: "bundled" } as const;
    const runs = new CommandRuns();
    runs.record(find);
    runs.recordFailure(find, 1, "denied");
    runs.recordFailure(find, 2);
    expect(runs.rows()).toEqual([
      { ...find, count: 1, exitCode: 2, failed: 2 },
    ]);
  });
});

it.each([
  ["if true; then echo a; else cat a; fi", ["true", "echo", "cat"]],
  ["case x in x) echo a ;; *) cat a ;; esac", ["echo", "cat"]],
  ["for ((i = 0; i < 1; i++)); do echo a; done", ["echo"]],
  ["while false; do echo a; done", ["false", "echo"]],
  ["f() { cat a; }; f", ["cat", "f"]],
  ["[[ -f a ]] && (( 1 )) && echo a", ["echo"]],
])("names the commands in %s", async (command, commands) => {
  const bash = await createBashEnv({ chatId, services, sessionId });
  const { metadata } = await bash.exec(command, {
    signal: AbortSignal.timeout(30_000),
  });
  expect(metadata?.commands).toEqual(commands);
});
