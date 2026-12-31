import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as setTimeoutPromise } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it as base, vi } from "vitest";

import {
  killSessionBackgroundProcesses,
  listChatBackgroundProcesses,
} from "../lib/background-processes";
import { chatDir } from "../lib/record-folders";
import { interruptWaits } from "../lib/wait-interrupts";
import { publisher } from "../rpc/publisher";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { usePlaces } from "../test/helpers/use-places";
import { AbsolutePathSchema } from "../schemas/paths";
import { runTool } from "../test/helpers/run-tool";
import { BashTool } from "./bash";
import { notePageDownload } from "../lib/chat/page-downloads";
import { noteTabCommand } from "../lib/tab-activity";
import { browserTargetOf } from "../types";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const model = createMockAIGatewayModel();

// Shorter than the product's, so a command that outlives one need not run long.
const TEST_GRACE_MS = 1000;
vi.mock(import("../lib/wait-interrupts"), async (importOriginal) => ({
  ...(await importOriginal()),
  MESSAGE_GRACE_MS: 1000,
  MIN_YIELD_MS: 250,
}));

/** What each session's shell calls did, as last written. */
const facts = vi.hoisted(() => new Map<string, unknown>());
vi.mock(import("../lib/chat-writes"), async (importOriginal) => {
  const { ChatWrites } = await importOriginal();
  const noting =
    (save: typeof ChatWrites.savePart): typeof ChatWrites.savePart =>
    (part, chatId) => {
      if (part.type === "data-stepFacts") {
        facts.set(part.metadata.sessionId, part.data);
      }
      return save(part, chatId);
    };
  return {
    ChatWrites: {
      ...ChatWrites,
      savePart: noting(ChatWrites.savePart),
      savePartSoFar: noting(ChatWrites.savePartSoFar),
    },
  };
});

// A command naming SEND sends another chat a message once its programs are
// done, as `<job> && instrument chats send` does.
const sentMessage = vi.hoisted(() => ({
  text: "The build passed.",
  title: "Release notes",
}));
// A command naming RAISE raises a card and hands work to a task as its
// first act, as an `instrument` command in a script does, then runs on.
const raised = vi.hoisted(() => ({
  askId: "ask_1",
  taskId: "ses_01M8FCWWX74N5CA7DG6N4NJ3HM",
}));
vi.mock(import("../lib/create-bash-env"), async (importOriginal) => {
  const original = await importOriginal();
  const { recordRaisedAsk } = await import("../lib/shell-commands/raised-asks");
  const { recordHandOff } = await import("../lib/shell-commands/task-hand-off");
  const { recordChatMessageSent } =
    await import("../lib/shell-commands/chat-messages-sent");
  const { ChatIdSchema: ids } = await import("../schemas/chat-id");
  return {
    ...original,
    createBashEnv: async (...args) => {
      const env = await original.createBashEnv(...args);
      const exec = env.exec.bind(env);
      env.exec = async (command, options) => {
        if (command.includes("SEND")) {
          const [job = "", after] = command.split("&& SEND");
          const done = await exec(job, options);
          recordChatMessageSent({ ...sentMessage, chat: ids.parse("notes") });
          return after ? exec(after, options) : done;
        }
        if (command.includes("RAISE")) {
          recordRaisedAsk(raised.askId);
          recordHandOff({
            kind: "created",
            sessionId: StoreId.SessionSchema.parse(raised.taskId),
          });
        }
        return exec(command, options);
      };
      return env;
    },
  };
});

/**
 * The only tests that put a real subprocess through the real interpreter.
 *
 * Everything else in this area drives a controllable double, which cannot catch
 * the failure mode that matters most here: the sink reads execa's merged output
 * stream directly, so a change to how that stream is obtained breaks streaming
 * while every doubled test keeps passing.
 */
let tasksDir: string;
let counter = 0;
beforeAll(async () => {
  tasksDir = await fs.mkdtemp(path.join(os.tmpdir(), "bg-e2e-"));
  // The tests run at once, and one that ends sets the places back to these:
  // every chat's folders stay where the others have them.
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(tasksDir),
    workFoldersDir: AbsolutePathSchema.parse(tasksDir),
  });
});
afterAll(async () => {
  await removeChatsDir(tasksDir);
});

function makeEnv() {
  const chatRoot = path.join(
    tasksDir,
    `01k${String(++counter).padStart(23, "0")}`,
  );
  const sessionId = StoreId.newSessionId();
  let chatId!: ChatId;
  async function setup() {
    await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
    chatId = createMockChatConfigForDir(chatRoot).chatId;
  }
  function toolOptions<TInput>(input: TInput) {
    return {
      input,
      model,
      sessionId,
      signal: new AbortController().signal,
      chatId,
    };
  }
  async function bash(command: string, yieldMs: number) {
    const result = await runTool(BashTool, toolOptions({ command, yieldMs }));
    return result._unsafeUnwrap();
  }
  /** Follows a process the way the agent does: a shell command, not a tool. */
  async function read(processId: string, waitMs: number) {
    return bash(`fg ${processId} --timeout ${waitMs}`, 30_000);
  }
  /**
   * What a command moved to the background has printed, once `text` is in it.
   * On a busy computer a program can be moved there before it has started.
   */
  async function printed(
    started: { output: string; processId?: string },
    text: string,
  ) {
    let { output } = started;
    for (let tries = 0; tries < 100 && !output.includes(text); tries++) {
      output += (await read(started.processId ?? "", 200)).output;
    }
    return output;
  }
  async function kill(processId: string) {
    return bash(`kill ${processId}`, 30_000);
  }
  /** The pid a program writes to a file in the work folder as it starts. */
  async function writtenPid(name: string) {
    return vi.waitFor(
      async () => {
        const pid = await fs.readFile(
          path.join(chatRoot, "work", `${name}.pid`),
          "utf8",
        );
        expect(pid).not.toBe("");
        return Number(pid);
      },
      { timeout: 20_000 },
    );
  }
  return {
    bash,
    get chatId() {
      return chatId;
    },
    chatRoot,
    kill,
    printed,
    read,
    sessionId,
    setup,
    toolOptions,
    writtenPid,
  };
}

const it = base.extend<{ env: ReturnType<typeof makeEnv> }>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest's fixture signature takes the fixtures object first
  env: async ({}, use) => {
    const env = makeEnv();
    await env.setup();
    await use(env);
    await killSessionBackgroundProcesses(env.sessionId);
  },
});

// One at a time on Windows, where real processes started side by side miss
// their timing on CI runners.
describe(
  "bash background processes, end to end",
  { concurrent: process.platform !== "win32" },
  () => {
    it("promotes a command that outlives its yield and streams its output", async ({
      env: { bash, chatRoot, kill, printed, read },
    }) => {
      await fs.writeFile(
        path.join(chatRoot, "work", "tick.js"),
        'setInterval(() => console.log("tick"), 100);\n',
        "utf8",
      );

      const started = await bash("node work/tick.js", 700);

      // Still running, so it has an id and no exit code.
      expect(started.processId).toBeDefined();
      expect(started.exitCode).toBeUndefined();
      // Streamed while it ran, which is the part a doubled test cannot prove.
      expect(await printed(started, "tick")).toContain("tick");

      const processId = started.processId ?? "";
      const readOutput = await read(processId, 400);
      expect(readOutput.output).toContain("is still running");
      // Only what arrived since the promoting call, not the whole log again.
      expect(readOutput.output).toContain("tick");

      const killed = await kill(processId);
      expect(killed.output).toContain(`Stopped ${processId}`);
    }, 30_000);

    it("shows each error where it happened", async ({ env: { bash } }) => {
      const result = await bash(
        'for f in a b; do echo "== $f"; node -e \'console.error(process.argv[1])\' "lost $f"; done; echo end',
        30_000,
      );
      expect(result.output).toBe("== a\nlost a\n== b\nlost b\nend\n");
    }, 30_000);

    it("keeps a redirected error out of the output", async ({
      env: { bash },
    }) => {
      const result = await bash(
        "cat missing 2>/dev/null; cat missing 2> err.txt; echo a; cat err.txt",
        30_000,
      );
      expect(result.output).toBe(
        "a\ncat: missing: No such file or directory\n",
      );
    }, 30_000);

    // The whole path the header list reads: the model's own `explanation` on the
    // tool call, through promotion, onto what the task reports as running. Proved
    // here rather than at `startBackgroundRun`, because every earlier link -- the
    // tool passing its input through, the schema keeping an optional field -- is
    // exactly where it would go missing.
    it("reports a promoted process under the explanation its call gave", async ({
      env: { chatId, chatRoot, kill, toolOptions },
    }) => {
      await fs.writeFile(
        path.join(chatRoot, "work", "serve.js"),
        "setInterval(() => {}, 1000);\n",
        "utf8",
      );

      const started = await runTool(
        BashTool,
        toolOptions({
          command: "node work/serve.js",
          explanation: "Starting the Node static server",
          yieldMs: 400,
        }),
      );
      const processId = started._unsafeUnwrap().processId ?? "";
      expect(processId).not.toBe("");

      const listed = listChatBackgroundProcesses(chatId).find(
        (process) => process.id === processId,
      );
      expect(listed?.explanation).toBe("Starting the Node static server");

      await kill(processId);
    }, 30_000);

    // Windows has no SIGTERM: a kill there ends the process before any handler runs.
    it.skipIf(process.platform === "win32")(
      "captures output a killed process writes while shutting down",
      async ({ env: { bash, chatRoot, kill, printed, read } }) => {
        await fs.writeFile(
          path.join(chatRoot, "work", "graceful.js"),
          [
            'process.on("SIGTERM", () => {',
            '  console.log("shutting down");',
            "  process.exit(0);",
            "});",
            'setInterval(() => console.log("beat"), 100);',
            "",
          ].join("\n"),
          "utf8",
        );

        const started = await bash("node work/graceful.js", 500);
        const processId = started.processId ?? "";
        // Its handler is in place once it prints.
        await printed(started, "beat");

        await kill(processId);

        // The kill waits for the child to actually exit, so its shutdown output is
        // still readable rather than cut off when the log closed.
        const readOutput = await read(processId, 0);
        expect(readOutput.output).not.toContain("is still running");
        expect(readOutput.output).toContain("shutting down");
      },
      30_000,
    );

    it.runIf(process.platform !== "win32")(
      "does not return from a kill until descendants are gone",
      async ({ env: { bash, chatRoot, kill, writtenPid } }) => {
        await fs.writeFile(
          path.join(chatRoot, "work", "parent.js"),
          [
            'const { spawn } = require("node:child_process");',
            'const fs = require("node:fs");',
            "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
            'fs.writeFileSync("work/child.pid", String(child.pid));',
            "setInterval(() => {}, 1000);",
            "",
          ].join("\n"),
          "utf8",
        );

        const started = await bash("node work/parent.js", 500);
        const processId = started.processId ?? "";
        const childPid = await writtenPid("child");

        try {
          const killed = await kill(processId);

          expect(killed.output).toContain(`Stopped ${processId}`);
          expect(killed.exitCode).toBe(0);
          expect(processExists(childPid)).toBe(false);
        } finally {
          if (processExists(childPid)) {
            process.kill(childPid, "SIGKILL");
            await setTimeoutPromise(20);
          }
        }
      },
      30_000,
    );

    it("records a failed call's stderr apart from what it printed", async ({
      env: { bash, chatRoot },
    }) => {
      await fs.writeFile(path.join(chatRoot, "work", "mail.txt"), "the mail\n");

      const failed = await bash("cat missing work/mail.txt", 10_000);
      expect(failed.exitCode).toBe(1);
      expect(failed.output).toContain("the mail");
      expect(failed.stderr).toContain("missing");
      expect(failed.stderr).not.toContain("the mail");

      const succeeded = await bash("cat missing; true", 10_000);
      expect(succeeded.exitCode).toBe(0);
      expect(succeeded.stderr).toBeUndefined();
    });

    it("names once the error a loop threw away each time, though the call exited 0", async ({
      env: { bash },
    }) => {
      const output = await bash(
        "mkdir here; for i in 1 2 3; do rg --files here gone 2>/dev/null | head -1; done",
        30_000,
      );
      expect(output.exitCode).toBe(0);
      expect(output.hiddenErrors).toEqual({
        failed: [
          {
            error: expect.stringMatching(/^rg: gone: .*\(os error 2\)$/),
            exitCode: 2,
            name: "rg",
          },
        ],
        more: 0,
      });
    });

    // The live output shows a program's stderr though the shell redirects it.
    it("does not call an error hidden that a background command's live output showed", async ({
      env: { bash, chatRoot, printed, read },
    }) => {
      await fs.writeFile(
        path.join(chatRoot, "work", "lose.js"),
        "console.error(`lost ${process.argv[2]}`); process.exit(3);\n",
        "utf8",
      );
      const started = await bash(
        "node work/lose.js first 2>/dev/null; until [ -e work/go ]; do sleep 0.05; done; node work/lose.js second 2>/dev/null; echo done",
        300,
      );
      expect(started.hiddenErrors).toBeUndefined();
      const before = await printed(started, "lost first");
      await fs.writeFile(path.join(chatRoot, "work", "go"), "", "utf8");
      const after = (await read(started.processId ?? "", 20_000)).output;

      expect(after).toContain("lost second");
      expect(after).toContain("finished with exit code 0");
      expect(before + after).not.toContain("does not show its error");
    }, 30_000);

    it("ends the next call's result with a background process that crashed, told once", async ({
      env: { bash, chatRoot },
    }) => {
      await fs.writeFile(
        path.join(chatRoot, "work", "crash.js"),
        'setTimeout(() => { console.error("boom"); process.exit(3); }, 800);\n',
        "utf8",
      );
      const started = await bash("node work/crash.js", 300);
      const processId = started.processId ?? "";
      expect(processId).not.toBe("");

      await new Promise((resolve) => setTimeout(resolve, 1500));
      const next = await bash("echo next", 10_000);

      expect(next.jobsEnded).toEqual([
        expect.stringContaining(
          `${processId} (\`node work/crash.js\`), which you left running in the background, finished with exit code 3`,
        ),
      ]);
      expect((await bash("echo again", 10_000)).jobsEnded).toBeUndefined();
    }, 30_000);

    it("ends a call that never drove the browser with a download its page started, told once", async ({
      env: { bash, chatId, chatRoot, sessionId },
    }) => {
      const tab = browserTargetOf(StoreId.newTabId());
      noteTabCommand(
        browser,
        { tabId: tab, targetId: tab },
        { chatId, sessionId },
      );
      notePageDownload(tab, "d1", {
        path: path.join(chatRoot, "work", "downloads", "report.pdf"),
        state: "running",
      });

      const next = await bash("ls", 10_000);

      expect(next.pageDownloads).toEqual([
        expect.stringContaining("is downloading report.pdf to "),
      ]);
      expect(next.pageDownloads?.[0]).toContain(
        "the file is incomplete until a later result says it finished.",
      );
      expect((await bash("ls", 10_000)).pageDownloads).toBeUndefined();
    });

    it("keeps the cards and hand-offs a command collected before it moved", async ({
      env: { bash },
      // A snapshot in a concurrent test needs the test's own expect.
      // oxlint-disable-next-line no-shadow -- a snapshot in a concurrent test needs the test's own expect
      expect,
    }) => {
      const started = await bash(": RAISE; sleep 5", 300);
      expect(started.processId).toBeDefined();
      expect({
        asks: started.asks,
        handOffs: started.handOffs,
      }).toMatchInlineSnapshot(`
      {
        "asks": [
          "ask_1",
        ],
        "handOffs": [
          {
            "kind": "created",
            "sessionId": "ses_01M8FCWWX74N5CA7DG6N4NJ3HM",
          },
        ],
      }
    `);
    }, 30_000);

    it("returns a fast command inline without registering anything", async ({
      env: { bash },
    }) => {
      const result = await bash("echo hello", 10_000);

      expect(result.exitCode).toBe(0);
      expect(result.output).toContain("hello");
      // No id and no log file: an ordinary command leaves nothing behind.
      expect(result.processId).toBeUndefined();
      expect(result.logFilePath).toBeUndefined();
    }, 30_000);

    it("reports a builtin-only command's output only when it finishes", async ({
      env: { bash, read },
    }) => {
      // No subprocess, so nothing streams; the interpreter reports at the end.
      const started = await bash(
        "for i in 1 2 3 4 5 6; do echo line $i; sleep 0.2; done",
        400,
      );
      const processId = started.processId ?? "";
      expect(processId).not.toBe("");
      expect(started.output).toBe("");

      const readOutput = await read(processId, 10_000);
      expect(readOutput.output).toContain("finished with exit code 0");
      expect(readOutput.output).toContain("line 6");
      // `fg` exits with the process's own code, which is what makes
      // `fg bg_1 && ...` mean what it looks like.
      expect(readOutput.exitCode).toBe(0);
    }, 30_000);

    it("redacts credentials from streamed output", async ({
      env: { bash, chatId, chatRoot, kill, printed },
    }) => {
      // A shim redacts the value it returns, which is what a foreground call
      // reports. A promoted call reports the streamed copy instead, so redaction
      // has to hold on the way through the sink as well.
      await fs.writeFile(
        path.join(chatRoot, "work", "leaky.js"),
        [
          `setTimeout(() => {`,
          `  console.log("remote: https://user:tok3n@example.com/repo.git");`,
          `  console.log("protocol=https\\npassword=hunter2");`,
          `}, 100);`,
          "setInterval(() => {}, 1000);",
          "",
        ].join("\n"),
        "utf8",
      );

      const started = await bash("node work/leaky.js", 900);
      const processId = started.processId ?? "";
      expect(processId).not.toBe("");

      const output = await printed(started, "password=");
      expect(output).toContain("https://***@example.com");
      expect(output).not.toContain("tok3n");
      expect(output).toContain("password=***");
      expect(output).not.toContain("hunter2");

      // The log file on disk is the other copy the streamed bytes reach. Read it
      // after the kill, which waits for the log to close, so this sees the whole
      // file rather than however much had flushed.
      await kill(processId);
      const log = await fs.readFile(
        path.join(chatDir(chatId), started.logFilePath ?? ""),
        "utf8",
      );
      expect(log).not.toContain("tok3n");
      expect(log).not.toContain("hunter2");
    }, 30_000);

    // A message for the session is heard at the agent's next step. It never ends
    // the command that step is running: the command moves to the background
    // and runs to its end, which wakes the session if the turn is over by then.
    for (const [when, arrivesMs] of [
      ["while it is being set up", 0],
      ["while it runs", 300],
    ] as const) {
      it(`moves a foreground command to the background when a message arrives ${when}, and lets it finish`, async ({
        env: { bash, chatId, chatRoot, read, sessionId },
        onTestFinished,
      }) => {
        const settled: unknown[] = [];
        const unsubscribe = publisher.subscribe(
          "backgroundProcess.settled",
          (event) => settled.push(event),
        );
        onTestFinished(unsubscribe);
        const running = bash(
          "until [ -e work/go ]; do sleep 0.05; done; echo went",
          60_000,
        );
        setTimeout(() => {
          interruptWaits(sessionId, { from: "user" });
        }, arrivesMs);
        const moved = await running;

        // No exit code: the call returned before the command ended.
        expect(moved.exitCode).toBeUndefined();
        expect(moved.processId).toBeDefined();
        expect(moved.movedForMessageFrom).toBe("user");
        const processId = moved.processId ?? "";
        expect(
          listChatBackgroundProcesses(chatId).find(
            (process) => process.id === processId,
          )?.status,
        ).toBe("running");

        await fs.writeFile(path.join(chatRoot, "work", "go"), "", "utf8");
        // Ended on its own, so the session's wake hears of it.
        await vi.waitFor(
          () => {
            expect(settled).toContainEqual({ id: chatId, sessionId });
          },
          { timeout: 10_000 },
        );
        expect(
          listChatBackgroundProcesses(chatId).find(
            (process) => process.id === processId,
          )?.status,
        ).toBe("exited");
        const readOutput = await read(processId, 0);
        expect(readOutput.output).toContain("finished with exit code 0");
        expect(readOutput.output).toContain("went");
      }, 30_000);
    }

    // Where the transcript reads each message from: once, whichever way the
    // call that sent it ended.
    describe("a message its command sends another chat", () => {
      const message = { ...sentMessage, chat: "notes" };

      it("is on the call's facts when the command had moved to the background, before the command ends", async ({
        env: { bash, chatRoot, kill, sessionId },
      }) => {
        const moved = await bash(
          "until [ -e work/go ]; do sleep 0.05; done && SEND sleep 30",
          300,
        );
        expect(moved.processId).toBeDefined();
        expect(moved.chatMessagesSent).toBeUndefined();

        await fs.writeFile(path.join(chatRoot, "work", "go"), "", "utf8");
        await vi.waitFor(
          () => {
            expect(facts.get(sessionId)).toMatchObject({
              chatMessagesSent: [message],
              settled: false,
            });
          },
          { timeout: 10_000 },
        );
        await kill(moved.processId ?? "");
        await vi.waitFor(
          () => {
            expect(facts.get(sessionId)).toMatchObject({
              chatMessagesSent: [message],
              settled: true,
            });
          },
          { timeout: 10_000 },
        );
      }, 30_000);

      it("is on the call's facts when the command is stopped after it", async ({
        env: { chatRoot, sessionId, toolOptions },
      }) => {
        const stop = new AbortController();
        const running = runTool(BashTool, {
          ...toolOptions({
            command: "true && SEND touch work/sent; sleep 30",
            yieldMs: 25_000,
          }),
          signal: stop.signal,
        });
        await vi.waitFor(() => fs.access(path.join(chatRoot, "work", "sent")), {
          timeout: 20_000,
        });
        stop.abort();

        // Whatever a stopped call answers, `runToolCall` writes none of it.
        await running;
        expect(facts.get(sessionId)).toMatchObject({
          chatMessagesSent: [message],
          settled: true,
        });
      }, 30_000);

      it("is on the output alone when the call finished with it", async ({
        env: { bash, sessionId },
      }) => {
        const result = await bash("true && SEND", 20_000);
        expect(result.chatMessagesSent).toEqual([message]);
        expect(facts.get(sessionId)).toBeUndefined();
      }, 30_000);
    });

    it("leaves a command that ends within the grace to answer for itself", async ({
      env: { bash, sessionId },
    }) => {
      const running = bash("sleep 0.5; echo quick", 60_000);
      setTimeout(() => {
        interruptWaits(sessionId, { from: "user" });
      }, 100);
      const result = await running;

      expect(result.processId).toBeUndefined();
      expect(result.exitCode).toBe(0);
      expect(result.output).toContain("quick");
    }, 30_000);

    it("moves a command a message arrived for no later than its window ends", async ({
      env: { bash, sessionId },
    }) => {
      const running = bash("sleep 30", 300);
      setTimeout(() => {
        interruptWaits(sessionId, { from: "user" });
      }, 100);
      const moved = await running;

      expect(moved.movedForMessageFrom).toBe("user");
      expect(moved.durationMs).toBeLessThan(TEST_GRACE_MS);
    }, 30_000);

    // Between two programs the bytes go through an OS pipe, so the live view
    // carries what the pipeline prints and never what one stage hands the next.
    it("streams what a promoted pipeline prints, not what its stages pass along", async ({
      env: { bash, chatRoot, read },
    }) => {
      await fs.writeFile(
        path.join(chatRoot, "work", "producer.js"),
        'setTimeout(() => process.stdout.write("lower\\n"), 700);\n',
        "utf8",
      );
      await fs.writeFile(
        path.join(chatRoot, "work", "uppercase.js"),
        "process.stdin.on('data', (chunk) => process.stdout.write(chunk.toString().toUpperCase()));\n",
        "utf8",
      );

      const started = await bash(
        "node work/producer.js | node work/uppercase.js",
        300,
      );
      const processId = started.processId ?? "";
      const readOutput = await read(processId, 10_000);

      expect(readOutput.output).not.toContain("is still running");
      expect(readOutput.output).not.toContain("[final shell output]");
      expect(readOutput.output).not.toContain("lower");
      expect(readOutput.output).toContain("LOWER");
    }, 30_000);

    it.for<[string, string, string[]]>([
      [
        "a pipeline",
        "node work/linger.js a | node work/linger.js b | wc -l",
        ["a", "b"],
      ],
      [
        "xargs -P",
        "printf 'c\\nd\\n' | xargs -P 2 -I {} node work/linger.js {}",
        ["c", "d"],
      ],
    ])(
      "kills every program of %s promoted to the background",
      { timeout: 30_000 },
      async (
        [, command, names],
        {
          env: { bash, chatRoot, kill, writtenPid },
          // expect.poll in a concurrent test needs the test's own expect.
          // oxlint-disable-next-line no-shadow -- expect.poll in a concurrent test needs the test's own expect
          expect,
        },
      ) => {
        await fs.writeFile(
          path.join(chatRoot, "work", "linger.js"),
          'require("fs").writeFileSync(`work/${process.argv[2]}.pid`, String(process.pid));\nsetInterval(() => console.log("tick"), 100);\n',
          "utf8",
        );

        const started = await bash(command, 700);
        const processId = started.processId ?? "";
        expect(processId).not.toBe("");
        const pids = await Promise.all(
          names.map(async (name) => {
            const written = await writtenPid(name);
            return process.platform === "linux"
              ? await hostPidOf(`work/linger.js\0${name}\0`)
              : written;
          }),
        );
        expect(pids.every(processExists)).toBe(true);

        const killed = await kill(processId);
        expect(killed.output).toContain(`Stopped ${processId}`);
        // Windows can report a process for a moment after taskkill ended it.
        await expect
          .poll(() => pids.filter(processExists), { timeout: 3000 })
          .toEqual([]);
      },
    );
  },
);

/**
 * The pid this computer knows a program by, found by its command line: on
 * Linux bubblewrap runs it in a pid namespace of its own, so the pid it sees
 * for itself is not one.
 */
async function hostPidOf(commandLine: string): Promise<number> {
  for (const entry of await fs.readdir("/proc")) {
    const line = await fs
      .readFile(`/proc/${entry}/cmdline`, "utf8")
      .catch(() => "");
    if (/^\d+$/.test(entry) && line.includes(commandLine)) {
      return Number(entry);
    }
  }
  return 0;
}

function processExists(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
