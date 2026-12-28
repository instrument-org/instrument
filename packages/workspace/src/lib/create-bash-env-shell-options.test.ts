import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the just-bash patch that reads `bash` and `sh` options as bash does.
 * Unpatched, only `-c` as the first argument worked: `bash -lc 'echo hi'`,
 * the shape models trained on other harnesses reach for first, failed with
 * `bash: -lc: No such file or directory` at exit 127.
 */
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({ services, sessionId, chatId });
  const result = await bash.exec(command, {
    signal: AbortSignal.timeout(30_000),
  });
  return {
    exitCode: result.exitCode,
    stderr: result.stderr,
    stdout: result.stdout,
  };
}

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "shell-options-")),
  );
  const chatRoot = path.join(tmpDir, "chats", "test");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
});

afterAll(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

it.each([
  "bash -lc 'echo hi'",
  "bash -l -c 'echo hi'",
  "bash -c -l 'echo hi'",
  "bash --login -c 'echo hi'",
  "bash -i -c 'echo hi'",
  "sh -lc 'echo hi'",
])("runs %s", async (command) => {
  expect(await run(command)).toEqual({
    exitCode: 0,
    stderr: "",
    stdout: "hi\n",
  });
});

it.each([
  ["bash -ec 'false; echo after'", { exitCode: 1, stderr: "", stdout: "" }],
  [
    "bash -euo pipefail -c 'false | true; echo after'",
    { exitCode: 1, stderr: "", stdout: "" },
  ],
  [
    "bash -xc 'echo hi'",
    { exitCode: 0, stderr: "+ echo hi\n", stdout: "hi\n" },
  ],
  [
    "printf 'false\\necho after\\n' > run.sh; bash -e run.sh",
    { exitCode: 1, stderr: "", stdout: "" },
  ],
])("applies the options of %s", async (command, result) => {
  expect(await run(command)).toEqual(result);
});

// Unpatched, `bash --version` failed `bash: --version: invalid option` at
// exit 2, so a model checking which bash it has learned nothing.
it.each(["bash --version", "sh --version"])(
  "%s prints the bash version it follows and just-bash",
  async (command) => {
    const result = await run(command);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(
      /^GNU bash, version \d+\.\d+\S* \(just-bash\)\n/,
    );
  },
);

// Unpatched, `if then` on line 2 was reported as `Parse error at 3:1: ...
// unexpected token `fi'`: the wrong token, at the end of the file.
it.each([
  [
    "printf 'echo ok\\nif then\\n' > syntax.sh; bash -n syntax.sh",
    "syntax.sh: line 2: syntax error near unexpected token `then'\n",
  ],
  [
    "bash -c 'if then'",
    "bash: -c: line 1: syntax error near unexpected token `then'\n",
  ],
])(
  "names the script, line and token of a syntax error: %s",
  async (command, stderr) => {
    expect(await run(command)).toEqual({ exitCode: 2, stderr, stdout: "" });
  },
);

// Guards the command name part of the same patch: unpatched, each is one
// command name with a space in it, not found at exit 127.
it.each([`run="echo hi"; $run there`, `f() { "$@"; }; f echo hi there`])(
  "splits a command held in a variable: %s",
  async (command) => {
    expect(await run(command)).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: "hi there\n",
    });
  },
);

// Guards the env exports part of the same patch.
it("env gives the variables it names to the shell it starts", async () => {
  expect(await run(`env GREETING=hi sh -c 'echo $GREETING'`)).toEqual({
    exitCode: 0,
    stderr: "",
    stdout: "hi\n",
  });
});
