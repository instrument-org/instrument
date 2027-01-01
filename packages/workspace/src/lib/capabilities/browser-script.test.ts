import { createMemoryAppsConfig } from "../apps/memory-config";
import { okAsync } from "neverthrow";
import { ChildProcess, spawn, spawnSync } from "node:child_process";
import { realpathSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { browserTargetOf } from "../../types";
import { agentBrowserPath } from "../agent-browser";
import { ChatWrites } from "../chat-writes";
import { createLocalBashEnv } from "../create-bash-env";
import { chatDir } from "../record-folders";
import { runtimeLayout } from "../runtime-dir";
import {
  BrowserFollowUp,
  withBrowserFollowUp,
} from "../shell-commands/agent-browser-follow-up";
import { CommandRuns, withCommandRuns } from "../shell-commands/command-runs";
import { owePopup, takePopups } from "../tab-activity";
import { openStepFacts, settleStepFacts } from "../transcript/step-facts";
import { workDir } from "../work-dir";
import { workspacePlaces } from "../workspace-places";
import { browserThrough } from "./browser";
import { answerChannel, openScriptChannel } from "./channel";
import { ensurePythonRuntime } from "./python-runtime";
import { AGENT_BROWSER_STUB_MESSAGE } from "./stub";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

// The agent-browser CLI is answered here; `node` and everything else the
// shell starts run for real. The command starts the CLI through execa on
// macOS and Linux, and through `spawn` on Windows, its output going to files.
vi.mock("execa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("execa")>();
  return { ...actual, execa: vi.fn(actual.execa) };
});
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const chatId = ChatIdSchema.parse("browser-script");

/** A Python on this computer for the shell's `python3`, where uv has one. */
const python = (() => {
  const found = spawnSync("uv", ["python", "find", "3.12"], {
    encoding: "utf8",
  });
  return found.status === 0 ? found.stdout.trim() : undefined;
})();
const sessionId = StoreId.newSessionId();

interface CliRun {
  /** The command's own words, after the session the wrapper names. */
  args: string[];
  env: Record<string, string | undefined>;
  input: string | undefined;
  session: string | undefined;
}

let runs: CliRun[] = [];
/** How the CLI ends a command the script asked for; the wrapper's own reads of the page are answered apart. */
let answer: (args: string[]) => {
  exitCode: number;
  stderr: string;
  stdout: string;
};
/** How long the CLI takes over each command. */
let cliMs = 0;

const TABS = JSON.stringify({
  data: {
    tabs: [{ active: true, title: "Orders", url: "https://example.com/" }],
  },
  success: true,
});
const NO_MESSAGES = JSON.stringify({
  data: { result: { loadedAt: 0, regions: [], url: "https://example.com/" } },
  success: true,
});

const PAGE = JSON.stringify({
  data: { snapshot: { kind: "full", tree: '- link "Next" [ref=e1]\n' } },
  success: true,
});
const LOADED = JSON.stringify({ data: {}, success: true });

/** Which of the wrapper's own checks of the page a run is, if it is one. */
function checkOf(args: string[]) {
  return args[0] === "--json" ? args[1] : args[0] === "tab" ? "tab" : undefined;
}

const CHECK_ANSWERS: Record<string, string> = {
  eval: NO_MESSAGES,
  snapshot: PAGE,
  tab: TABS,
  wait: LOADED,
};

/** Notes a run of the CLI, and how it ends. */
function runCli(
  words: string[],
  env: Record<string, string | undefined>,
  input: string | undefined,
) {
  const at = words.indexOf("--session");
  const args = at === -1 ? words : words.slice(at + 2);
  const run: CliRun = {
    args,
    env,
    input,
    session: at === -1 ? undefined : words[at + 1],
  };
  runs.push(run);
  const checked = CHECK_ANSWERS[checkOf(args) ?? ""];
  const ended =
    checked === undefined
      ? answer(args)
      : { exitCode: 0, stderr: "", stdout: checked };
  return { ended, run };
}

beforeEach(async () => {
  knowChat(chatId);
  await mkdir(chatDir(chatId), { recursive: true });
  await mkdir(workDir(chatId), { recursive: true });
  runs = [];
  cliMs = 0;
  answer = (args) => ({
    exitCode: 0,
    stderr: "",
    stdout: `${args.join(" ")}\n`,
  });
  const { execa } = await import("execa");
  const actual = await vi.importActual<typeof import("execa")>("execa");
  // execa's overloads and its subprocess carry far more than a run of the
  // CLI reads back.
  vi.mocked(execa).mockImplementation(((
    file: string,
    given: string[],
    options: {
      cancelSignal?: AbortSignal;
      env?: Record<string, string | undefined>;
      input?: Buffer;
    },
  ) => {
    // On a Mac the CLI runs under a profile, as a launcher's last operands.
    const wrapped = given.indexOf(agentBrowserPath());
    if (file !== agentBrowserPath() && wrapped === -1) {
      return actual.execa(file, given, options as never);
    }
    const words =
      file === agentBrowserPath() ? given : given.slice(wrapped + 1);
    // A stopped command starts nothing, as execa starts nothing for one.
    if (options.cancelSignal?.aborted) {
      return Object.assign(
        Promise.resolve({ exitCode: undefined, stderr: "", stdout: "" }),
        { once: () => undefined },
      );
    }
    const { ended } = runCli(
      words,
      options.env ?? {},
      options.input?.toString("utf8"),
    );
    return Object.assign(
      sleep(cliMs).then(() => ended),
      { once: () => undefined },
    );
  }) as never);
  if (process.platform !== "win32") {
    return;
  }
  const { spawn: actualSpawn } =
    await vi.importActual<typeof import("node:child_process")>(
      "node:child_process",
    );
  // spawn's overloads are more than a mock's one signature can spell.
  vi.mocked(spawn).mockImplementation(((
    file: string,
    given: string[],
    options: {
      env?: Record<string, string | undefined>;
      stdio?: ["pipe", number, number];
    },
  ) => {
    if (file !== agentBrowserPath()) {
      return actualSpawn(file, given, options as never);
    }
    const { ended, run } = runCli(given, options.env ?? {}, undefined);
    // The files close as soon as the CLI has started.
    if (options.stdio) {
      writeSync(options.stdio[1], ended.stdout);
      writeSync(options.stdio[2], ended.stderr);
    }
    const child = new ChildProcess();
    child.stdin = new Writable({
      write: (chunk, _encoding, done) => {
        run.input = `${run.input ?? ""}${String(chunk)}`;
        done();
      },
    });
    setTimeout(() => child.emit("exit", ended.exitCode), cliMs);
    return child;
  }) as never);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

/** The words of the commands the script asked for, leaving out the wrapper's own reads of the page. */
function asked() {
  return runs
    .map((run) => run.args)
    .filter((args) => checkOf(args) === undefined);
}

async function shell() {
  return createLocalBashEnv({
    chatId,
    services: createMockServices({ ...NO_APP, browser, tabHost: {}, apps }),
    sessionId,
  });
}

function node(code: string) {
  return `node --input-type=module <<'EOF'\n${code}\nEOF`;
}

describe("instrument.browser in a script", () => {
  it("runs each command as the shell's agent-browser does, as the session, and hands back what it printed", async () => {
    const bash = await shell();
    const result = await bash.exec(
      node(`const opened = await instrument.browser("open", "https://example.com/orders?page=2");
const title = await instrument.browser(["get", "title"]);
const piped = await instrument.browser("eval", "--stdin", { stdin: "document.title" });
console.log(JSON.stringify([opened, title, piped]));`),
    );

    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual([
      "open https://example.com/orders?page=2\n",
      "get title\n",
      "eval --stdin\n",
    ]);
    expect(asked()).toEqual([
      ["open", "https://example.com/orders?page=2"],
      ["get", "title"],
      ["eval", "--stdin"],
    ]);
    // The session's own tabs in the app's browser, as a typed command gets.
    expect(runs.every((run) => run.session === sessionId)).toBe(true);
    expect(
      runs.every((run) => run.env.AGENT_BROWSER_PROVIDER === "instrument"),
    ).toBe(true);
    expect(runs.find((run) => run.args[0] === "eval")?.input).toBe(
      "document.title",
    );
  });

  it("resolves a file the command names from the folder the script was started in", async () => {
    const bash = await shell();
    const result = await bash.exec(
      `mkdir -p shots && cd shots && echo png > photo.png && ${node(`await instrument.browser("upload", "@e1", "photo.png");`)}`,
    );

    expect(result.stderr).toBe("");
    // Handed over where it really is, past the temp folder's link on macOS.
    expect(asked()).toEqual([
      [
        "upload",
        "@e1",
        realpathSync(path.join(workDir(chatId), "shots", "photo.png")),
      ],
    ]);
  });

  it.each([
    [["--session", "mine", "open", "https://example.com"]],
    [["--cdp", "9222", "open", "https://example.com"]],
    [["close"]],
    [["batch"]],
  ])("refuses %j in the words the shell refuses it in", async (words) => {
    const bash = await shell();
    const typed = await bash.exec(`agent-browser ${words.join(" ")}`);
    const result = await bash.exec(
      node(`try {
  await instrument.browser(${JSON.stringify(words)});
} catch (error) {
  console.log(JSON.stringify([error.name, error.exitCode, error.stderr, error.stdout]));
}`),
    );

    expect(typed.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual([
      "InstrumentError",
      1,
      typed.stderr,
      "",
    ]);
    expect(runs).toEqual([]);
  });

  it("rejects with a failed command's exit code and what it printed", async () => {
    answer = () => ({
      exitCode: 1,
      stderr: "✗ Element not found: @e9\n",
      stdout: "",
    });
    const followUp = new BrowserFollowUp();
    const bash = await shell();
    const result = await withBrowserFollowUp(followUp, () =>
      bash.exec(
        node(`try {
  await instrument.browser("click", "@e9");
} catch (error) {
  console.log(JSON.stringify([error.message, error.exitCode, error.stderr]));
}
await instrument.browser("click", "@e9");`),
      ),
    );

    expect(result.stdout).toBe(
      `${JSON.stringify(["✗ Element not found: @e9", 1, "✗ Element not found: @e9\n"])}\n`,
    );
    // Uncaught, the failure ends the script and its output names it.
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("InstrumentError: ✗ Element not found");
    // And the end of the call would name one its output hid.
    expect(followUp.takeFailures("").failed).toEqual([
      { command: "click @e9", error: "Element not found: @e9" },
      { command: "click @e9", error: "Element not found: @e9" },
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "leaves a process the script starts with no way to it",
    async () => {
      // Studio puts the runtime folder's bin first on its own PATH, which
      // every program it starts gets.
      vi.stubEnv(
        "PATH",
        [
          runtimeLayout(workspacePlaces().runtimeDir).bin,
          process.env.PATH,
        ].join(path.delimiter),
      );
      const bash = await shell();
      const result = await bash.exec(
        node(`import { spawnSync } from "node:child_process";
const started = spawnSync("agent-browser", ["eval", "document.title"], { encoding: "utf8" });
console.log(JSON.stringify([started.status, started.stdout, started.stderr]));
const child = spawnSync(process.execPath, ["-e", "console.log(typeof instrument, process.env.INSTRUMENT_CHANNEL)"], { encoding: "utf8" });
console.log(child.stdout.trim());`),
      );

      expect(result.stderr).toBe("");
      const [first, second] = result.stdout.trim().split("\n");
      expect(JSON.parse(first ?? "")).toEqual([
        127,
        "",
        `${AGENT_BROWSER_STUB_MESSAGE}\n`,
      ]);
      expect(second).toBe("undefined undefined");
      expect(runs).toEqual([]);
    },
  );

  it("stops a script in the middle of its loop when the bash call is stopped, keeping what it had to tell", async () => {
    cliMs = 20;
    const controller = new AbortController();
    const bash = await shell();
    const running = bash
      .exec(
        node(`for (let page = 1; ; page++) {
  await instrument.browser("open", "https://example.com/orders?page=" + page);
}`),
        { signal: controller.signal },
      )
      .catch((error: unknown) => error);
    await vi.waitFor(() => {
      expect(asked().length).toBeGreaterThanOrEqual(3);
    });

    // Owed while a command runs, which ends after the stop.
    const popup = {
      from: browserTargetOf(StoreId.newTabId()),
      tabId: "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B",
      url: "https://example.com/receipt",
    };
    owePopup(sessionId, popup);
    controller.abort();
    await running;
    const stoppedAt = asked().length;
    await sleep(100);

    expect(asked()).toHaveLength(stoppedAt);
    expect(takePopups(sessionId)).toEqual([popup]);
  });

  it("leaves what the command adds for the model to the end of the bash call, once", async () => {
    const from = browserTargetOf(StoreId.newTabId());
    owePopup(sessionId, {
      from,
      tabId: "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B",
      url: "https://example.com/receipt",
    });
    const followUp = new BrowserFollowUp();
    const commandRuns = new CommandRuns();
    const bash = await shell();
    const result = await withCommandRuns(commandRuns, () =>
      withBrowserFollowUp(followUp, () =>
        bash.exec(
          node(`for (const page of [1, 2, 3]) {
  process.stdout.write(await instrument.browser("open", "https://example.com/orders?page=" + page));
}`),
        ),
      ),
    );

    // The script read each command's own output and nothing else.
    expect(result.stdout).toBe(
      [1, 2, 3]
        .map((page) => `open https://example.com/orders?page=${page}\n`)
        .join(""),
    );
    expect(runs.filter((run) => checkOf(run.args) === "snapshot")).toEqual([]);
    expect(followUp.scripted).toBe(true);
    expect(followUp.takeNews("")).toEqual([
      `The page in tab ${from} opened https://example.com/receipt as a popup, which is a new tab of this chat, tab_01M5Q2CY3JB5G7KJVE1QA1HK0B: \`agent-browser tab tab_01M5Q2CY3JB5G7KJVE1QA1HK0B\` switches to it.`,
    ]);
    expect(followUp.takeNews("")).toEqual([]);

    // The page as the whole call left it, read once.
    const page = await followUp.take(new AbortController().signal, "");
    expect(page).toMatchObject({ after: "open", kind: "full" });
    expect(runs.filter((run) => checkOf(run.args) === "snapshot")).toHaveLength(
      1,
    );
    expect(
      await followUp.take(new AbortController().signal, ""),
    ).toBeUndefined();

    // The session log counts the commands the script ran.
    expect(
      commandRuns.rows().find((row) => row.name === "agent-browser"),
    ).toMatchObject({ count: 3, source: "bundled" });
  });

  // As for typed commands: the script has seen the page it left.
  it("attaches no page when the script read the page after its last change", async () => {
    const followUp = new BrowserFollowUp();
    const bash = await shell();
    await withBrowserFollowUp(followUp, () =>
      bash.exec(
        node(`await instrument.browser("open", "https://example.com/orders");
await instrument.browser("eval", "document.title");`),
      ),
    );

    expect(
      await followUp.take(new AbortController().signal, ""),
    ).toBeUndefined();
    expect(runs.filter((run) => checkOf(run.args) === "snapshot")).toEqual([]);
  });
});

describe("the page a bash call drives", () => {
  /**
   * Runs a command or script as one bash call, and gives back the page its facts
   * said it drove while the CLI was running each command it was asked for.
   */
  async function drivenWhileRunning(
    run: string | ((step: StoreId.Part) => Promise<{ stderr: string }>),
  ) {
    const saved: SessionMessagePart.Type[] = [];
    vi.spyOn(ChatWrites, "savePart").mockImplementation((part) => {
      saved.push(part);
      return okAsync(part);
    });
    const step = StoreId.newPartId();
    openStepFacts({
      chatId,
      messageId: StoreId.newMessageId(),
      sessionId,
      step,
    });
    const pages: unknown[] = [];
    answer = (args) => {
      const facts = saved
        .flatMap((part) => (part.type === "data-stepFacts" ? [part.data] : []))
        .at(-1);
      pages.push(facts?.page);
      return { exitCode: 0, stderr: "", stdout: `${args.join(" ")}\n` };
    };
    const result =
      typeof run === "string"
        ? await (
            await createLocalBashEnv({
              callPartId: step,
              chatId,
              services: createMockServices({
                ...NO_APP,
                browser,
                tabHost: {},
                apps,
              }),
              sessionId,
            })
          ).exec(run)
        : await run(step);
    settleStepFacts(step);
    return { pages, result };
  }

  it.each([
    [
      "a script's instrument.browser",
      node(`await instrument.browser("open", "https://example.com/orders");`),
    ],
    [
      "a command bash -c runs",
      `bash -c 'agent-browser open https://example.com/orders'`,
    ],
  ])("is told by the browser bridge as %s starts", async (_name, command) => {
    const { pages, result } = await drivenWhileRunning(command);

    expect(result.stderr).toBe("");
    expect(pages).toEqual([
      { changesPage: true, url: "https://example.com/orders" },
    ]);
  });

  // The shell's own `python3` needs the app's runtime folder, so the script
  // runs as that one does: the module over the bash call's channel.
  it.skipIf(python === undefined)(
    "is told for a Python script's instrument.browser",
    async () => {
      const { pages, result } = await drivenWhileRunning(async (step) => {
        const channel = await openScriptChannel(
          answerChannel({
            chatId,
            partId: step,
            role: "chat",
            runBrowser: browserThrough(() =>
              createLocalBashEnv({
                callPartId: step,
                chatId,
                services: createMockServices({
                  ...NO_APP,
                  browser,
                  tabHost: {},
                  apps,
                }),
                sessionId,
              }),
            ),
            services: createMockServices({
              ...NO_APP,
              browser,
              tabHost: {},
              apps,
            }),
            sessionId,
          }),
        );
        try {
          const { modules, site } = await ensurePythonRuntime();
          const { env, tokenLine } = channel.handOver;
          const actual = await vi.importActual<typeof import("execa")>("execa");
          const ran = await actual.execa(
            python ?? "python3",
            ["-c", 'import instrument; instrument.browser("click", "@e1")'],
            {
              env: { ...env, PYTHONPATH: [site, modules].join(path.delimiter) },
              reject: false,
              ...(tokenLine && { stdio: ["pipe", "pipe", "pipe", tokenLine] }),
            },
          );
          return { stderr: ran.stderr };
        } finally {
          channel.close();
        }
      });

      expect(result.stderr).toBe("");
      expect(pages).toEqual([{ changesPage: true }]);
    },
  );

  it("keeps a call that changed the page as changing it through a read after", async () => {
    const { pages } = await drivenWhileRunning(
      "AB=agent-browser; $AB get title && $AB scroll down && $AB get title",
    );

    expect(pages).toEqual([
      { changesPage: false },
      { changesPage: true },
      { changesPage: true },
    ]);
  });
});
