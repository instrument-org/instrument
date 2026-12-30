import { execa } from "execa";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it as base, vi } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { usePlaces } from "../../test/helpers/use-places";
import { AbsolutePathSchema } from "../../schemas/paths";
import { runTool } from "../../test/helpers/run-tool";
import { BashTool } from "../../tools/bash";
import {
  killBackgroundProcess,
  killSessionBackgroundProcesses,
  noteJobsHandedTo,
  listBackgroundProcesses,
} from "../background-processes";
import { interruptWaits } from "../wait-interrupts";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";

const model = createMockAIGatewayModel();

// Shorter than the product's, so a program that never ends is sent to the
// background without a real wait.
vi.mock(import("../wait-interrupts"), async (importOriginal) => ({
  ...(await importOriginal()),
  MIN_YIELD_MS: 250,
}));

/**
 * Drives the job commands the way the agent reaches them: as shell commands
 * inside a real `bash` call, against a real subprocess.
 */
let tasksDir: string;
let counter = 0;
beforeAll(async () => {
  tasksDir = await fs.mkdtemp(path.join(os.tmpdir(), "bg-cmd-"));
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
    await fs.writeFile(
      path.join(chatRoot, "work", "tick.js"),
      'setInterval(() => console.log("tick"), 100);\n',
      "utf8",
    );
  }
  async function bash(command: string, yieldMs = 30_000) {
    const result = await runTool(BashTool, {
      input: { command, yieldMs },
      model,
      sessionId,
      signal: new AbortController().signal,
      chatId,
    });
    return result._unsafeUnwrap();
  }
  async function startTicker() {
    const started = await bash("node work/tick.js", 500);
    return started.processId ?? "";
  }
  return { bash, chatRoot, sessionId, setup, startTicker };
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
  "background job commands",
  { concurrent: process.platform !== "win32" },
  () => {
    it("names the task a process was handed to", async ({
      env: { bash, sessionId },
    }) => {
      noteJobsHandedTo(sessionId, ["bg_7"], "t3");

      const waited = await bash("fg bg_7");
      const killed = await bash("kill bg_7");

      expect(waited.output).toContain(
        "fg: bg_7 was handed to task t3, which waits on it.",
      );
      expect(killed.output).toContain(
        "kill: bg_7 was handed to task t3, which waits on it.",
      );
    });

    it("lists nothing before anything has been promoted", async ({
      env: { bash },
    }) => {
      const listed = await bash("jobs");
      expect(listed.output).toContain("No background processes.");
      expect(listed.exitCode).toBe(0);
    }, 30_000);

    it("lists a running process and survives across calls", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      // A separate `bash` call: shell state does not carry across calls, but the
      // registry does, which is the whole point of the command.
      const listed = await bash("jobs");
      expect(listed.output).toContain(processId);
      expect(listed.output).toContain("running");
      expect(listed.output).toContain("node work/tick.js");
    }, 30_000);

    it("composes with a pipeline so filtering happens before the output is paid for", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      // A real window rather than a snapshot: the ticker emits every 100ms, and
      // the promoting call already drained whatever had arrived by then.
      const filtered = await bash(`fg ${processId} --timeout 400 | rg -c tick`);
      expect(filtered.exitCode).toBe(0);
      // Just the count, not the ticks themselves.
      expect(filtered.output.trim()).toMatch(/^\d+$/);
    }, 30_000);

    it("bounds an open-ended wait by the call it is running inside", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      // No `--timeout`, on a process that never exits, inside a short call. Left
      // to its own ten-minute default the wait would outlive the call and be
      // promoted itself, answering with a second process id instead of output.
      const waited = await bash(`fg ${processId}`, 1000);
      expect(waited.processId).toBeUndefined();
      expect(waited.output).toContain(`${processId} is still running`);
      expect(waited.exitCode).toBe(124);
    }, 30_000);

    it("lowers an explicit timeout to what the call has left", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      // Asking for ten minutes inside a one-second call is the same trap wearing
      // an argument, so the window still wins.
      const waited = await bash(`fg ${processId} --timeout 600000`, 1000);
      expect(waited.processId).toBeUndefined();
      expect(waited.output).toContain(`${processId} is still running`);
    }, 30_000);

    it("reports jobs as json for a machine to read", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      const listed = await bash("jobs --json");
      const parsed = JSON.parse(listed.output) as {
        id: string;
        status: string;
      }[];
      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.id).toBe(processId);
      expect(parsed[0]?.status).toBe("running");
    }, 30_000);

    it("accepts a %n job spec and a signal flag the way a shell would", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();
      const jobNumber = processId.replace("bg_", "");

      const killed = await bash(`kill -9 %${jobNumber}`);
      expect(killed.exitCode).toBe(0);
      expect(killed.output).toContain(`Stopped ${processId}`);
    }, 30_000);

    // The line the sandbox draws: the agent stops what it started, and nothing
    // else on the computer. Looking stays allowed.
    it.skipIf(process.platform === "win32")(
      "refuses a pid the conversation did not start, and leaves it running",
      async ({ env: { bash } }) => {
        const outside = execa("sleep", ["98731"], { reject: false });
        try {
          const pid = outside.pid ?? 0;
          const killed = await bash(`kill ${pid}`);
          expect(killed.exitCode).toBe(1);
          expect(killed.output).toContain(
            `kill: ${pid} is not a process this conversation started, so it can't be stopped from here. \`jobs -l\` lists the ones you can stop.`,
          );
          const piped = await bash(`echo ${pid} | xargs kill -9`);
          expect(piped.output).toContain("is not a process this conversation");
          const looked = await bash(`kill -0 ${pid}`);
          expect(looked.exitCode).toBe(0);
          expect(outside.exitCode).toBeNull();
        } finally {
          outside.kill();
          await outside;
        }
        const gone = await bash(`kill -0 ${outside.pid ?? 0}`);
        expect(gone.output).toContain("No such process");
      },
      30_000,
    );

    it.skipIf(process.platform === "win32")(
      "stops a program a job started by its pid",
      async ({ env: { bash, startTicker } }) => {
        const processId = await startTicker();
        const listed = await bash("jobs -l");
        const pid = /\s(\d+)\s/.exec(listed.output)?.[1] ?? "";
        expect(listed.output).toContain(processId);
        expect(Number(pid)).toBeGreaterThan(0);
        expect((await bash("jobs -p")).output.trim()).toBe(pid);

        const killed = await bash(`echo ${pid} | xargs kill`);
        expect(killed.exitCode).toBe(0);
        expect(killed.output).toContain(`Stopped ${pid} (${processId})`);
        expect((await bash("jobs")).output).toContain("stopped by your `kill`");
      },
      30_000,
    );

    it.skipIf(process.platform === "win32")(
      "sends any other signal straight to a program it started",
      async ({ env: { bash, chatRoot } }) => {
        await fs.writeFile(
          path.join(chatRoot, "work", "reload.js"),
          'process.on("SIGHUP", () => console.log("reloaded")); setInterval(() => {}, 1000); console.log("up");\n',
          "utf8",
        );
        const started = await bash("node work/reload.js &");
        const processId = started.processId ?? "";
        expect(processId).toMatch(/^bg_\d+$/);
        const pid = started.pids?.[0] ?? 0;
        expect(pid).toBeGreaterThan(0);

        const hup = await bash(`kill -HUP ${pid}`);
        expect(hup.exitCode).toBe(0);
        const read = await bash(`fg ${processId} --timeout 1000`);
        expect(read.output).toContain("reloaded");
        expect(read.output).toContain(`${processId} is still running`);
        expect((await bash(`kill -0 ${processId}`)).exitCode).toBe(0);
      },
      30_000,
    );

    it("backgrounds a trailing `&` at once, and refuses any other", async ({
      env: { bash, sessionId },
    }) => {
      const started = performance.now();
      const backgrounded = await bash("node work/tick.js &");
      expect(performance.now() - started).toBeLessThan(5000);
      expect(backgrounded.backgrounded).toBe(true);
      expect(backgrounded.processId).toMatch(/^bg_\d+$/);

      const refused = await bash("node work/tick.js & echo $!");
      expect(refused.exitCode).toBe(2);
      expect(refused.output).toContain("Nothing ran");
      expect(listBackgroundProcesses(sessionId)).toHaveLength(1);

      // One that ends on the spot answers in the call that started it. Asked
      // again when a busy computer took longer than that to start node.
      await vi.waitFor(
        async () => {
          const failed = await bash("node work/missing.js &");
          expect(failed.processId).toBeUndefined();
          expect(failed.exitCode).not.toBe(0);
        },
        { timeout: 20_000 },
      );
    }, 30_000);

    it("lists signals the way bash does", async ({ env: { bash } }) => {
      const listed = await bash("kill -l");
      expect(listed.output).toContain(" 1) SIGHUP");
      expect(listed.output).toContain("15) SIGTERM");
      expect((await bash("kill -l 9")).output.trim()).toBe("KILL");
      expect((await bash("kill -l TERM")).output.trim()).toBe("15");
      expect((await bash("kill -BOGUS bg_1")).output).toContain(
        "BOGUS: invalid signal specification",
      );
    }, 30_000);

    it("treats `wait` as `fg` rather than letting the builtin swallow it", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();

      // `wait` cannot be shadowed, and the builtin exits 0 with no output, which
      // reads as "finished, wrote nothing". The alias is what keeps the agent's
      // strongest prior from producing that answer.
      const waited = await bash(`wait ${processId} --timeout 0`);
      expect(waited.output).toContain(`${processId} is still running`);
      // It answers as what was typed.
      const missing = await bash("wait bg_99");
      expect(missing.output).toContain('wait: no background process "bg_99".');
    }, 30_000);

    it("stops several processes in one call", async ({
      env: { bash, startTicker },
    }) => {
      const first = await startTicker();
      const second = await startTicker();

      const before = await bash("jobs");
      expect(before.output).toContain(first);
      expect(before.output).toContain(second);

      // One call where the tool surface needed three.
      const killed = await bash(`kill ${first} ${second}`);
      expect(killed.exitCode).toBe(0);
      const after = await bash("jobs");
      expect(after.output).not.toContain("running");
    }, 30_000);

    // `fg bg_1 && pnpm test` is the idiom the description sells, so a process that
    // was stopped rather than finished must not read as success: the work the
    // chained command depends on was cut short. Interrupting the interpreter
    // usually leaves a real 124 behind, but a stop that never confirms leaves no
    // exit code at all, and that is the case a `?? 0` would have called success.
    it("fails a wait on a process that was stopped rather than finished", async ({
      env: { bash, startTicker },
    }) => {
      const processId = await startTicker();
      await bash(`kill ${processId}`);

      const waited = await bash(`fg ${processId}`);
      expect(waited.exitCode).not.toBe(0);

      const chained = await bash(`fg ${processId} && echo reached`);
      expect(chained.output).not.toContain("reached");
    }, 30_000);

    it("holds back a command chained to a process still running, whichever of several it is", async ({
      env: { bash, startTicker },
    }) => {
      const running = await startTicker();
      const waited = await bash(`fg ${running} && echo reached`, 1000);
      expect(waited.output).toContain(`${running} is still running`);
      expect(waited.output).not.toContain("reached");

      const finished = (await bash("node -e 'setTimeout(() => {}, 400)'", 100))
        .processId;
      const both = await bash(
        `fg ${finished}; fg ${running} ${finished} --timeout 0 && echo reached`,
      );
      expect(both.output).toContain(`${finished} finished`);
      expect(both.output).not.toContain("reached");
    }, 30_000);

    // The interpreter leaves exit 124 behind when a run is aborted, and "finished
    // with exit code 124" read as the command failing on its own. Who asked for
    // the stop is what the agent needs, since the user's stop button is a
    // decision it must not undo.
    it("says who stopped a process rather than reporting an exit code", async ({
      env: { bash, sessionId, startTicker },
    }) => {
      const processId = await startTicker();
      const [running] = listBackgroundProcesses(sessionId);
      await killBackgroundProcess({ by: "user", id: processId, sessionId });
      expect(running?.status).toBe("running");

      const waited = await bash(`fg ${processId}`);
      expect(waited.output).toContain(
        `${processId} was stopped by the user after`,
      );
      expect(waited.output).toContain("Do not start it again unless asked to.");
      expect(waited.output).not.toContain("finished with exit code");

      const own = await startTicker();
      await bash(`kill ${own}`);
      const ownWait = await bash(`fg ${own}`);
      expect(ownWait.output).toContain(`${own} was stopped by your \`kill\``);
      expect(ownWait.output).not.toContain("Do not start it again");

      const listed = await bash("jobs");
      expect(listed.output).toContain("stopped by the user");
      expect(listed.output).toContain("stopped by your `kill`");
    }, 30_000);

    // A message for the session is heard at the agent's next step, and a step
    // that is a long wait would hold it for the whole window.
    for (const [when, arrivesMs] of [
      ["while it is being set up", 0],
      ["while it waits", 300],
    ] as const) {
      it(`ends a wait early when a message arrives ${when}`, async ({
        env: { bash, sessionId, startTicker },
      }) => {
        const processId = await startTicker();

        const started = performance.now();
        const waiting = bash(`fg ${processId}`, 20_000);
        setTimeout(() => {
          interruptWaits(sessionId, { from: "user" });
        }, arrivesMs);
        const waited = await waiting;

        expect(performance.now() - started).toBeLessThan(5000);
        // The `fg` call answers for itself rather than being moved to the
        // background as a second process.
        expect(waited.processId).toBeUndefined();
        expect(waited.output).toContain(`${processId} is still running`);
        expect(waited.output).toContain("A message arrived for you");
        expect(waited.exitCode).toBe(124);
      }, 30_000);
    }
  },
);
