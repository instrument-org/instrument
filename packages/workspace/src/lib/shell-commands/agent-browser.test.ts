import { createMemoryAppsConfig } from "../apps/memory-config";
import { Bash, createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { eventsOf } from "../../test/helpers/browser-events";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  createMockChatConfig,
  createStubBrowserConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import {
  agentBrowserRuns,
  answerAgentBrowser,
} from "../../test/helpers/agent-browser-runs";
import {
  type BrowserConfig,
  browserTargetOf,
  type BrowserTargetId,
  parseBrowserTargetId,
  type TabSound,
  type TabSoundNews,
} from "../../types";
import { agentBrowserSocketDir } from "../agent-browser";
import { daemonAnswering } from "../../test/helpers/agent-browser-daemon";
import { tabsAnswering } from "../../test/helpers/answer-tabs";
import { scriptStillRunningMessage } from "../running-page-script";
import { notePageDownload } from "../chat/page-downloads";
import { notePageEvent } from "../page-requests";
import { noteTabCommand } from "../tab-activity";
import { refuseAmbiguousRoleFind } from "../strict-role-find";
import { sessionLayout } from "../session-layout";
import { type TabHost } from "../tab-host";
import {
  buildBashFs,
  buildWorkspaceFsLayout,
  shellPath,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import {
  GLOBAL_BOOL_FLAGS,
  GLOBAL_VALUE_FLAGS,
  RESTORE_FLAG,
} from "./agent-browser-args";
import {
  agentBrowserCommandDescription,
  browserFreeReadEnv,
  classifyInvocation,
  createAgentBrowserCommand,
  isBrowserFreeRead,
  isDaemonConfigRace,
  isExternalBrowserInvocation,
  resolveAgentBrowserPathArgs,
} from "./agent-browser";
import {
  BrowserFollowUp,
  LIVE_REGION_SETTLE_MS,
  withBrowserFollowUp,
} from "./agent-browser-follow-up";
import {
  DOCUMENT_WAIT_TIMEOUT_MS,
  documentWait,
} from "./agent-browser-loading";
import { NETWORK_IDLE_GAVE_UP, namedWaitGaveUp } from "./agent-browser-wait";
import { createMockServices } from "../../test/helpers/mock-services";

const apps = createMemoryAppsConfig();

vi.mock("execa");
/** The browser and the window's tabs a command has, which a test sets as it needs. */
let browser: BrowserConfig;
let tabHost: TabHost;
beforeEach(() => {
  browser = createStubBrowserConfig();
  tabHost = {};
});
const services = createMockServices({
  apps,
  get browser() {
    return browser;
  },
  get tabHost() {
    return tabHost;
  },
});

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

/**
 * The command as a shell of the session's builds it, its layout read when it
 * runs, after the test has made the chat.
 */
function commandFor(chatId: ChatId, sessionId: StoreId.Session) {
  return {
    execute: async (args: string[], ctx: typeof mockCtx) =>
      createAgentBrowserCommand({
        chatId,
        layout: await sessionLayout({ chatId, sessionId }),
        services,
        sessionId,
      }).execute(args, ctx),
  };
}

const mockCtx = createCommandContext({
  cwd: "/",
  env: new Map<string, string>(),
  fs: new InMemoryFs(),
  stdin: EMPTY_BYTES,
});

const DOCUMENT_WAIT_ARGS = documentWait({
  timeoutMs: DOCUMENT_WAIT_TIMEOUT_MS,
}).args;

const UNCHANGED_SNAPSHOT = {
  exitCode: 0,
  stderr: "",
  stdout: JSON.stringify({
    data: { snapshot: { kind: "unchanged", revision: 2 } },
    success: true,
  }),
};

/** Whether a run is the wait for a loading document, which the command adds ahead of the agent's own. */
function isAside(args: string[]) {
  return (
    args.slice(-DOCUMENT_WAIT_ARGS.length).join("\0") ===
    DOCUMENT_WAIT_ARGS.join("\0")
  );
}

/** The runs of the CLI without the ones {@link isAside} names. */
async function agentBrowserRunsOfItsOwn() {
  return (await agentBrowserRuns()).filter((run) => !isAside(run.args));
}

/** What upstream prints for an error that mentions a timeout, a load-state wait's aside. */
const upstreamTimeout = {
  exitCode: 1,
  stderr:
    "✗ Operation timed out. The page may still be loading or the element may not exist.\n",
  stdout: "",
};

describe("createAgentBrowserCommand", () => {
  const chatId = ChatIdSchema.parse("test");
  const sessionId = StoreId.newSessionId();
  const command = commandFor(chatId, sessionId);

  beforeEach(() => {
    createMockChatConfig(chatId);
  });

  it("returns managed help with read guidance", async () => {
    const result = await command.execute(["--help"], mockCtx);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("agent-browser read");
    expect(result.stdout).toContain(
      "Read the active page as agent-friendly text",
    );
  });

  it("blocks a harness-owned flag", async () => {
    const result = await command.execute(
      ["--session", "value", "open"],
      mockCtx,
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("flag --session is not allowed");
  });

  // Connected to the app's browser, which is already running, the CLI
  // drops an extension.
  it.each([
    [["--extension", "/Users/sam/ext", "open", "https://example.com"]],
    [["open", "https://example.com", "--extension=/Users/sam/ext"]],
  ])("refuses --extension, which has no effect here: %j", async (args) => {
    const result = await command.execute(args, mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "agent-browser: flag --extension has no effect on Instrument's browser: an extension loads only into a browser agent-browser starts itself, and this one is already running.\n",
    );
    expect(await agentBrowserRuns()).toEqual([]);
  });

  it.each([
    {
      args: ["window", "new"],
      stderr:
        "agent-browser: `window` is not available in this browser: the windows are Instrument's. Open a tab with `agent-browser tab new <url>`, or put one in front of the user with `instrument window show <url or path>`.\n",
    },
    {
      args: ["record", "start", "take.webm"],
      stderr:
        "agent-browser: `record` is not available in this browser: a page cannot be recorded to video here. Use `agent-browser screenshot` instead.\n",
    },
    {
      args: ["--json", "device", "list"],
      stderr:
        "agent-browser: `device` is not available in this browser: it lists iOS simulators for agent-browser's iOS provider, and Instrument's browser is the only one here. `set device <name>` is a different command.\n",
    },
  ])(
    "refuses $args with what to run in its place",
    async ({ args, stderr }) => {
      expect(await command.execute(args, mockCtx)).toEqual({
        exitCode: 1,
        stderr,
        stdout: "",
      });
      expect(await agentBrowserRuns()).toEqual([]);
    },
  );

  it("serves the CLI's core guide, led by what differs in this app", async () => {
    const result = await command.execute(["skills", "get", "core"], mockCtx);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/^# agent-browser in Instrument\n/);
    expect(result.stdout).toContain("## Reading a page");
  });

  it("prints one of the guide's references alone with --ref", async () => {
    const result = await command.execute(
      ["skills", "get", "core", "--ref", "snapshot-refs"],
      mockCtx,
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).not.toContain("# agent-browser in Instrument");
    expect(result.stdout).toMatch(/^# /);
    expect(
      await command.execute(
        ["skills", "get", "core", "--ref=references/snapshot-refs.md"],
        mockCtx,
      ),
    ).toEqual(result);
  });

  it.each([
    {
      args: ["skills", "get", "core", "--ref", "authentication"],
      stderr:
        "agent-browser: Reference not found: authentication. Available here: references/instrument.md, references/commands.md, references/snapshot-refs.md, references/trust-boundaries.md.\n",
    },
    {
      args: ["skills", "get", "core", "--ref"],
      stderr:
        "agent-browser: --ref needs a value. Usage: agent-browser skills get core --ref <ref>\n",
    },
    {
      args: ["skills", "get", "core", "--full", "--ref", "commands"],
      stderr:
        "agent-browser: --ref cannot be combined with --full. Usage: agent-browser skills get core --ref <ref>\n",
    },
  ])("refuses $args", async ({ args, stderr }) => {
    expect(await command.execute(args, mockCtx)).toEqual({
      exitCode: 1,
      stderr,
      stdout: "",
    });
  });

  it.each([
    ["skills", "get", "electron"],
    ["skills", "path", "core"],
  ])(
    "refuses %s, which describes running agent-browser elsewhere",
    async (...args) => {
      const result = await command.execute(args, mockCtx);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("only `skills get core`");
    },
  );

  it.each([
    { subcommand: "auth" },
    { subcommand: "connect" },
    { subcommand: "session" },
  ])(
    "blocks workspace-managed subcommand $subcommand",
    async ({ subcommand }) => {
      const result = await command.execute([subcommand], mockCtx);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        `subcommand '${subcommand}' is not available`,
      );
    },
  );

  it("blocks a subcommand hidden behind a global flag's value", async () => {
    const result = await command.execute(["--headers", "{}", "close"], mockCtx);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("subcommand 'close' is not available");
  });

  describe("adblock", () => {
    const unblocked = new Set<string>();
    let workspaceBlocking = true;
    const driven = browserTargetOf(StoreId.newTabId());
    /** The chat's tabs, as its window lists them. */
    let chatTabs: string[] = [];

    beforeEach(() => {
      unblocked.clear();
      chatTabs = [driven];
      tabHost.tabs = tabsAnswering(() => ({
        pages: chatTabs.map((id) => ({
          id,
          title: "",
          url: "https://example.com/",
        })),
      }));
      workspaceBlocking = true;
      browser = {
        ...browser,
        contentBlocking: (targets, blocking) => {
          for (const target of targets) {
            if (blocking === false) {
              unblocked.add(target);
            } else if (blocking === true) {
              unblocked.delete(target);
            }
          }
          return Promise.resolve({
            task: targets.every((target) => !unblocked.has(target)),
            workspace: workspaceBlocking,
          });
        },
      };
    });

    it("turns blocking off and on for the chat's tabs without spawning the CLI", async () => {
      const off = await command.execute(["adblock", "off"], mockCtx);
      expect(off.stdout).toMatchInlineSnapshot(`
        "Ad blocking is off in this chat's open tab, until \`agent-browser adblock on\` or the app restarts. A tab opened after this, a popup included, blocks ads again: run \`adblock off\` there too. The user's own setting is unchanged.
        Reload the page (\`agent-browser reload\`) for the change to apply.
        "
      `);
      expect(unblocked.has(driven)).toBe(true);

      const status = await command.execute(["adblock"], mockCtx);
      expect(status.stdout).toContain("off in this chat's open tab");

      const on = await command.execute(["adblock", "on"], mockCtx);
      expect(on.stdout).toMatchInlineSnapshot(`
        "Ad blocking is on in this chat's tabs.
        Reload the page (\`agent-browser reload\`) for the change to apply.
        "
      `);
      expect(unblocked.has(driven)).toBe(false);
    });

    it("says the user's own setting wins when they turned blocking off", async () => {
      workspaceBlocking = false;
      const result = await command.execute(["adblock", "off"], mockCtx);
      expect(result.stdout).toMatchInlineSnapshot(`
        "Ad blocking is off: the user turned it off for every page.
        "
      `);
    });

    it("asks for a page first when the chat has no tabs", async () => {
      chatTabs = [];
      const result = await command.execute(["adblock", "off"], mockCtx);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Open the page first");
    });

    it("refuses a mode it does not know", async () => {
      const result = await command.execute(["adblock", "maybe"], mockCtx);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("adblock [on|off]");
    });
  });
});

describe("classifyInvocation", () => {
  const managed = { hasNoWindow: false };
  it.each([
    [["--help"], managed, "help"],
    [["--session", "x", "open", "a.com"], managed, "refuse"],
    [["adblock", "off"], managed, "adblock"],
    [["skills", "get", "core"], managed, "skills"],
    [["dashboard"], managed, "refuse"],
    [["--version"], managed, "info"],
    [["--cdp", "9222", "snapshot"], managed, "refuse"],
    // Its path is checked later, against the folder rules.
    [["--init-script", "hook.js", "open", "a.com"], managed, "tabs"],
    [["read", "https://example.com"], managed, "read"],
    [["open", "a.com"], { ...managed, hasNoWindow: true }, "headless"],
    [["open", "a.com"], managed, "tabs"],
    [["tab"], managed, "tabs"],
    [["tab", "keep", "frozen", "tab_01"], managed, "refuse"],
    [["window", "new"], managed, "refuse"],
    [["device", "list"], managed, "refuse"],
    // The setting named alike, which emulates a device in the page.
    [["set", "device", "iPhone 15"], managed, "tabs"],
    // Aliases of commands the app keeps to itself.
    [["quit"], managed, "refuse"],
    [["exit"], managed, "refuse"],
    [["plugins", "list"], managed, "refuse"],
    [
      ["poppy", "join", "https://a.com", "--authorizer", "x"],
      managed,
      "refuse",
    ],
    [["confirm", "c1"], managed, "refuse"],
    [["deny", "c1"], managed, "refuse"],
    [["flow", "run", "checkout"], managed, "refuse"],
    // A global flag's value is not the command.
    [["--input-mode", "human", "close"], managed, "refuse"],
    [["--input-mode", "human", "click", "@e1"], managed, "tabs"],
    [["--capture", "flow", "open", "a.com"], managed, "refuse"],
    [["wait", "#spinner", "--state", "hidden"], managed, "tabs"],
    [["--state", "auth.json", "wait", "#spinner"], managed, "refuse"],
    [["--json", "tab", "--", "keep", "live"], managed, "refuse"],
    // What follows the `--` is the command's data, as it is to the CLI.
    [["type", "@e1", "--", "--allowed-domains"], managed, "tabs"],
    [["fill", "@e1", "--", "--session", "x", "--help"], managed, "tabs"],
    [["type", "@e1", "--", "--extension", "--version"], managed, "tabs"],
    [
      ["--allowed-domains", "a.com", "type", "@e1", "--", "x"],
      managed,
      "refuse",
    ],
    [
      ["type", "@e1", "--allowed-domains", "a.com", "--", "x"],
      managed,
      "refuse",
    ],
    // A `--` a value flag takes is its value, and ends no options.
    [["--user-agent", "--", "--session", "x", "open"], managed, "refuse"],
  ])("%j with %j is %s", (args, config, kind) => {
    expect(classifyInvocation(args, config).kind).toBe(kind);
  });

  // Every global flag the CLI takes, with what the app does with a command
  // that carries it. A flag added to the tables shows up here undecided, as
  // one that passes: refuse it where it selects another browser or
  // connection, or keeps something for the session beyond its command.
  // `--download-path` and `--screenshot-dir` pass with their value dropped.
  it("decides what a command carrying each global flag is", () => {
    const decisions = Object.fromEntries(
      [...GLOBAL_VALUE_FLAGS, ...GLOBAL_BOOL_FLAGS, RESTORE_FLAG]
        .toSorted()
        .map((flag) => [
          flag,
          classifyInvocation(
            GLOBAL_VALUE_FLAGS.has(flag)
              ? [flag, "value", "snapshot"]
              : [flag, "snapshot"],
            managed,
          ).kind,
        ]),
    );
    expect(decisions).toMatchInlineSnapshot(`
      {
        "--action-policy": "refuse",
        "--allow-file-access": "tabs",
        "--allowed-domains": "refuse",
        "--annotate": "tabs",
        "--args": "tabs",
        "--auto-connect": "refuse",
        "--ca-cert": "refuse",
        "--capabilities": "refuse",
        "--capture": "refuse",
        "--cdp": "refuse",
        "--cdp-headers": "refuse",
        "--color-scheme": "tabs",
        "--config": "refuse",
        "--confirm-actions": "refuse",
        "--confirm-interactive": "tabs",
        "--content-boundaries": "tabs",
        "--debug": "tabs",
        "--device": "tabs",
        "--download-path": "tabs",
        "--enable": "tabs",
        "--engine": "tabs",
        "--executable-path": "refuse",
        "--extension": "refuse",
        "--fix": "tabs",
        "--headed": "tabs",
        "--headers": "tabs",
        "--hide-scrollbars": "tabs",
        "--idle-timeout": "tabs",
        "--ignore-https-errors": "tabs",
        "--init-script": "tabs",
        "--input-mode": "tabs",
        "--json": "tabs",
        "--max-output": "tabs",
        "--max-sessions": "refuse",
        "--model": "tabs",
        "--namespace": "refuse",
        "--no-auto-connect": "tabs",
        "--no-auto-dialog": "tabs",
        "--no-ca-cert": "tabs",
        "--no-pin-tab": "tabs",
        "--no-webmcp": "tabs",
        "--observe": "tabs",
        "--offline": "tabs",
        "--pin-tab": "refuse",
        "--profile": "refuse",
        "--provider": "refuse",
        "--proxy": "tabs",
        "--proxy-bypass": "tabs",
        "--quick": "tabs",
        "--quiet": "tabs",
        "--relaunch": "refuse",
        "--restore": "refuse",
        "--restore-check-fn": "refuse",
        "--restore-check-text": "refuse",
        "--restore-check-url": "refuse",
        "--restore-save": "refuse",
        "--screenshot-dir": "tabs",
        "--screenshot-format": "tabs",
        "--screenshot-quality": "tabs",
        "--session": "refuse",
        "--session-name": "refuse",
        "--smooth-scrolling": "tabs",
        "--state": "refuse",
        "--use-system-ca": "tabs",
        "--user-agent": "tabs",
        "--verbose": "tabs",
        "--webgpu": "tabs",
      }
    `);
  });
});

describe("isBrowserFreeRead", () => {
  it.each([
    { args: ["read", "https://example.com"] },
    { args: ["read", "example.com/docs"] },
    { args: ["read", "--llms", "index", "https://example.com"] },
    { args: ["read", "https://example.com", "--filter", "auth", "--outline"] },
    { args: ["read", "https://example.com", "--headers", '{"A":"b"}'] },
    { args: ["--json", "read", "https://example.com"] },
  ])("treats $args as a fetch that needs no browser", ({ args }) => {
    expect(isBrowserFreeRead(args)).toBe(true);
  });

  it.each([
    // Reads the active page, which only exists in the managed target.
    { args: ["read"] },
    { args: ["read", "--llms", "full"] },
    // Launch configuration: the CLI would answer it with its own browser.
    { args: ["read", "https://example.com", "--headed"] },
    { args: ["read", "https://example.com", "--engine", "firefox"] },
    // Not the read command at all.
    { args: ["open", "https://example.com"] },
    { args: [] },
    // The CLI's read parser rejects inline flag values, so it never fetches.
    { args: ["read", "--llms=index", "https://example.com"] },
  ])("keeps $args on the target-backed path", ({ args }) => {
    expect(isBrowserFreeRead(args)).toBe(false);
  });
});

describe("browserFreeReadEnv", () => {
  it("drops launch configuration the CLI would answer with its own browser", () => {
    const result = browserFreeReadEnv({
      AGENT_BROWSER_ARGS: "--single-process",
      AGENT_BROWSER_DOWNLOAD_PATH: "/task/work/downloads",
      AGENT_BROWSER_HEADED: "1",
      HOME: "/task/.instrument/agent-browser-home",
      HTTPS_PROXY: "http://127.0.0.1:8080",
      PATH: "/usr/bin",
    });

    expect(result).toEqual({
      AGENT_BROWSER_IDLE_TIMEOUT_MS: "300000",
      AGENT_BROWSER_SOCKET_DIR: agentBrowserSocketDir(process.pid),
      HOME: "/task/.instrument/agent-browser-home",
      PATH: "/usr/bin",
    });
  });
});

describe("resolveAgentBrowserPathArgs", () => {
  // The chat's folder as this computer spells it, which the daemon is
  // handed, and as the agent's shell does, which differs on Windows.
  const chat = path.resolve("/Users/sam/chat");
  const shell = shellPath(chat);
  const host = (...segments: string[]) => path.join(chat, ...segments);
  let fs = new InMemoryFs();
  let layout: WorkspaceFsLayout;

  beforeEach(async () => {
    createMockChatConfig(ChatIdSchema.parse("paths"));
    layout = buildWorkspaceFsLayout({
      chatHostRoot: WorkDirSchema.parse(chat),
      rules: {
        home: path.resolve("/Users/sam"),
        rules: [],
        dangerouslyAllowEveryFolder: false,
      },
    });
    fs = new InMemoryFs();
    await fs.mkdir(`${shell}/attachments`, { recursive: true });
    await fs.mkdir(`${shell}/work`, { recursive: true });
    await fs.writeFile(`${shell}/attachments/back.png`, "back");
    await fs.writeFile(`${shell}/work/front.png`, "front");
    await fs.writeFile(`${shell}/work/image.png`, "image");
  });

  it.each([
    [["screenshot", "img", "--path", "out.png"]],
    [["screenshot", "--output=out.png"]],
    [["pdf", "--path", "out.pdf"]],
    [["download", "@e1", "--out", "file.zip"]],
  ])("refuses a flag where the file goes: %j", async (args) => {
    expect(
      await resolveAgentBrowserPathArgs(
        args,
        { cwd: `${shell}/work`, fs },
        layout,
      ),
    ).toEqual({ error: expect.stringContaining("unknown flag '--") });
  });

  it.each([
    [["screenshot", "img", "--", "--path"], host("work", "--path")],
    [["screenshot", "--threshold=0.1", "out.png"], host("work", "out.png")],
  ])("takes the file %j names", async (args, file) => {
    const result = await resolveAgentBrowserPathArgs(
      args,
      { cwd: `${shell}/work`, fs },
      layout,
    );
    expect(result).toEqual({ args: [...args.slice(0, -1), file] });
  });

  it("hands upload files to the daemon absolute, against the shell's cwd", async () => {
    const result = await resolveAgentBrowserPathArgs(
      [
        "--json",
        "upload",
        "@e1",
        "front.png",
        "--quiet",
        "../attachments/back.png",
        `${shell}/work/image.png`,
      ],
      { cwd: `${shell}/work`, fs },
      layout,
    );

    expect(result).toEqual({
      args: [
        "--json",
        "upload",
        "@e1",
        host("work", "front.png"),
        "--quiet",
        host("attachments", "back.png"),
        host("work", "image.png"),
      ],
    });
  });

  it.each([
    {
      name: "missing file in the chat's folder",
      path: "attachments/missing.png",
    },
    { name: "file URL", path: `file://${shell}/output/x.png` },
  ])("refuses an upload of a $name", async ({ path: operand }) => {
    const result = await resolveAgentBrowserPathArgs(
      ["upload", "@e1", operand],
      { cwd: shell, fs },
      layout,
    );

    expect(result).toEqual({
      // On Windows the ":" past the scheme names a stream, which the rules
      // refuse before anything looks for the file.
      error:
        process.platform === "win32" && operand.startsWith("file:")
          ? expect.stringContaining("by one of its streams")
          : `Upload file not found: "${operand}".`,
    });
  });

  it.each([
    {
      args: ["eval", "// a comment\n(() => /a\\/b/.test('a/b'))()"],
      name: "an eval script opening with a comment",
    },
    { args: ["fill", "@e1", "/help"], name: "a fill value opening with /" },
    {
      args: ["wait", "--fn", "/ready/.test(document.title)"],
      name: "a wait function opening with a regex",
    },
    {
      args: ["fill", "@e1", "attachments/image.png"],
      name: "a relative path that is not an upload",
    },
  ])("passes $name through as typed", async ({ args }) => {
    const result = await resolveAgentBrowserPathArgs(
      args,
      { cwd: shell, fs },
      layout,
    );

    expect(result).toEqual({ args });
  });

  it.each([
    [
      ["screenshot", "shot.png"],
      ["screenshot", host("work", "shot.png")],
    ],
    // The CLI takes an image name in capitals for a path too.
    [
      ["screenshot", "Shot.PNG"],
      ["screenshot", host("work", "Shot.PNG")],
    ],
    [
      ["screenshot", ".hero", "a.png"],
      ["screenshot", ".hero", host("work", "a.png")],
    ],
    [
      ["screenshot", "@e2"],
      ["screenshot", "@e2"],
    ],
    [
      ["screenshot", `${shell}/work/page.png`],
      ["screenshot", host("work", "page.png")],
    ],
  ])("resolves %j's file operands only", async (args, expected) => {
    const result = await resolveAgentBrowserPathArgs(
      args,
      { cwd: `${shell}/work`, fs },
      layout,
    );
    expect(result).toEqual({ args: expected });
  });
});

/**
 * The CLI and its browser read and write files as the person, outside the
 * sandbox, so a file operand meets the folder rules before it is handed on:
 * a folder closed in Settings, a read-only one, and a link in the work
 * folder to a closed file, against the work folder the defaults write to.
 */
describe("agent-browser file operands and the folder rules", () => {
  let root = "";
  let layout: WorkspaceFsLayout;
  let ctx = mockCtx;

  beforeEach(async () => {
    createMockChatConfig(ChatIdSchema.parse("rules"));
    root = realpathSync(
      mkdtempSync(path.join(os.tmpdir(), "agent-browser-rules-")),
    );
    for (const folder of ["work", "closed", "shelf"]) {
      mkdirSync(path.join(root, folder));
    }
    writeFileSync(path.join(root, "closed", "secret.txt"), "secret");
    writeFileSync(path.join(root, "closed", "baseline.png"), "png");
    writeFileSync(path.join(root, "shelf", "form.pdf"), "pdf");
    writeFileSync(path.join(root, "work", "photo.png"), "png");
    writeFileSync(path.join(root, "closed", "hook.js"), "js");
    writeFileSync(path.join(root, "work", "hook.js"), "js");
    symlinkSync(
      path.join(root, "closed", "secret.txt"),
      path.join(root, "work", "notes.txt"),
    );
    layout = buildWorkspaceFsLayout({
      chatHostRoot: WorkDirSchema.parse(path.join(root, "work")),
      rules: {
        home: root,
        rules: [
          { level: "never", path: path.join(root, "closed"), source: "folder" },
          {
            level: "readOnly",
            path: path.join(root, "shelf"),
            source: "folder",
          },
        ],
        dangerouslyAllowEveryFolder: false,
      },
    });
    ctx = {
      ...mockCtx,
      cwd: shellPath(path.join(root, "work")),
      fs: await buildBashFs(layout, { maxFileReadSize: 1024 * 1024 }),
    };
  });

  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  // The daemon is handed host paths, and a note names a path as the agent's
  // shell does, which differs on Windows: both read as <root>, with `/`.
  const resolve = async (args: string[]) => {
    const result = await resolveAgentBrowserPathArgs(args, ctx, layout);
    return "error" in result
      ? { error: result.error.replaceAll(shellPath(root), "<root>") }
      : {
          args: result.args.map((arg) =>
            arg.replaceAll(root, "<root>").replaceAll(path.sep, "/"),
          ),
        };
  };

  it.each([
    { args: ["upload", "@e1", "../closed/secret.txt"], name: "an upload" },
    {
      args: ["upload", "--", "@e1", "../closed/secret.txt"],
      name: "an upload after --",
    },
    {
      args: ["upload", "@e1", "notes.txt"],
      name: "an upload through a link in the work folder",
    },
    {
      args: ["diff", "screenshot", "--baseline", "../closed/baseline.png"],
      name: "a diff baseline",
    },
    {
      args: ["--init-script", "../closed/hook.js", "open", "https://x.com"],
      name: "a page init script",
    },
    {
      args: ["open", "https://x.com", "--init-script", "notes.txt"],
      name: "a page init script through a link in the work folder",
    },
    {
      args: ["--init-script=../closed/hook.js", "open", "https://x.com"],
      name: "a page init script spelled with =",
    },
    {
      args: ["cookies", "set", "--curl", "../closed/secret.txt"],
      name: "a file of cookies",
    },
    {
      args: [
        "cookies",
        "set",
        "--domain",
        "x.com",
        "--",
        "--curl",
        "notes.txt",
      ],
      name: "a file of cookies after --, through a link in the work folder",
    },
    {
      args: ["webmcp", "invoke", "echo", "--params", "@../closed/secret.txt"],
      name: "a page tool's input file",
    },
    {
      args: ["webmcp", "invoke", "echo", "@../closed/secret.txt"],
      name: "a page tool's input file after the tool",
    },
    {
      args: ["webmcp", "invoke", "--", "echo", "--frame", "F", "@notes.txt"],
      name: "a page tool's input file past -- and another flag",
    },
  ])("refuses $name from a closed folder", async ({ args }) => {
    const result = await resolve(args);

    expect(result).toEqual({
      error: expect.stringContaining(
        "is marked Not allowed in Settings › Permissions. Only they can change that setting. Don't look for another way in.",
      ),
    });
  });

  it("names the operand and why, as the shell's other commands do", async () => {
    expect(await resolve(["upload", "@e1", "../closed/secret.txt"]))
      .toMatchInlineSnapshot(`
        {
          "error": "../closed/secret.txt: Permission denied
        "<root>/closed/secret.txt" is marked Not allowed in Settings › Permissions. Only they can change that setting. Don't look for another way in.",
        }
      `);
  });

  it.each([
    { args: ["screenshot", "../closed/page.png"] },
    { args: ["screenshot", "@e1", "../closed/page"] },
    { args: ["pdf", "../closed/page"] },
    { args: ["download", "@e1", "../closed/report.csv"] },
    { args: ["trace", "stop", "../closed/trace.json"] },
    { args: ["profiler", "stop", "../closed/profile.json"] },
    { args: ["network", "har", "stop", "../closed/traffic.har"] },
    {
      args: [
        "diff",
        "screenshot",
        "--baseline",
        "photo.png",
        "-o",
        "../closed/d.png",
      ],
    },
    // The CLI passes over a `--`, so the file is the word after it.
    { args: ["screenshot", "--", "../closed/page.png"] },
    { args: ["screenshot", "--", "body", "../closed/page.png"] },
    { args: ["screenshot", "body", "--", "../closed/page.png"] },
    { args: ["screenshot", "--full", "--", "body", "--closed/../../closed/p"] },
    { args: ["pdf", "--", "../closed/page"] },
    { args: ["download", "--", "@e1", "../closed/report.csv"] },
    { args: ["download", "@e1", "--", "../closed/report.csv"] },
    { args: ["trace", "stop", "--", "../closed/trace.json"] },
    { args: ["profiler", "stop", "--", "../closed/profile.json"] },
    { args: ["network", "har", "stop", "--", "../closed/traffic.har"] },
    { args: ["wait", "--download", "../closed/report.csv"] },
    { args: ["wait", "-d", "../closed/report.csv"] },
    // The CLI takes `--timeout` and its value out before it reads the path.
    { args: ["wait", "--download", "--timeout", "5000", "../closed/r.csv"] },
  ])("refuses $args writing into a closed folder", async ({ args }) => {
    expect(await resolve(args)).toEqual({
      error: expect.stringContaining("Permission denied"),
    });
  });

  it("refuses a write into a read-only folder", async () => {
    expect(await resolve(["pdf", "../shelf/page.pdf"])).toEqual({
      error: expect.stringContaining("is read-only."),
    });
  });

  // The shell on Windows reads no folder outside the ones it mounts, so an
  // upload finds nothing there to send.
  it.skipIf(process.platform === "win32")(
    "uploads from a read-only folder",
    async () => {
      expect(await resolve(["upload", "@e1", "../shelf/form.pdf"])).toEqual({
        args: ["upload", "@e1", "<root>/shelf/form.pdf"],
      });
    },
  );

  it("refuses a page init script that is not there", async () => {
    expect(
      await resolve(["--init-script", "gone.js", "open", "https://x.com"]),
    ).toEqual({ error: 'Init script not found: "gone.js".' });
  });

  it.each([
    [["screenshot"], ["screenshot"]],
    [
      ["--init-script", "hook.js", "open", "https://x.com"],
      ["--init-script", "<root>/work/hook.js", "open", "https://x.com"],
    ],
    [
      ["--init-script=hook.js", "open", "https://x.com"],
      ["--init-script=<root>/work/hook.js", "open", "https://x.com"],
    ],
    [
      ["screenshot", "shot.png"],
      ["screenshot", "<root>/work/shot.png"],
    ],
    [
      ["download", "@e1", "report.csv"],
      ["download", "@e1", "<root>/work/report.csv"],
    ],
    [
      ["upload", "@e1", "photo.png"],
      ["upload", "@e1", "<root>/work/photo.png"],
    ],
    // The `--` stays where it was, and the file after it is the one spelled out.
    [
      ["upload", "--", "@e1", "photo.png"],
      ["upload", "--", "@e1", "<root>/work/photo.png"],
    ],
    [
      ["pdf", "--", "page.pdf"],
      ["pdf", "--", "<root>/work/page.pdf"],
    ],
    [
      ["screenshot", "--", "body", "shot.png"],
      ["screenshot", "--", "body", "<root>/work/shot.png"],
    ],
    // Text after the `--` that spells a flag is the page's, not a file.
    [
      ["type", "@e1", "--", "--init-script=hook.js"],
      ["type", "@e1", "--", "--init-script=hook.js"],
    ],
    [
      ["wait", "--download", "report.csv", "--timeout", "5000"],
      ["wait", "--download", "<root>/work/report.csv", "--timeout", "5000"],
    ],
    [
      ["cookies", "set", "--curl", "hook.js", "--domain", "x.com"],
      ["cookies", "set", "--curl", "<root>/work/hook.js", "--domain", "x.com"],
    ],
    [
      ["webmcp", "invoke", "echo", "--params", "@hook.js"],
      ["webmcp", "invoke", "echo", "--params", "@<root>/work/hook.js"],
    ],
    // Words of these commands the CLI opens no file for stay as typed: a
    // wait it answers ahead of the download, a cookie's value and path, a
    // tool's JSON, and a second input, which it refuses unread.
    ...[
      ["wait", "--download"],
      ["wait", "--text", "Done", "--download", "../closed/report.csv"],
      ["cookies", "set", "id", "../closed/secret.txt", "--path", "/api"],
      ["cookies", "get", "--curl", "../closed/secret.txt"],
      ["webmcp", "invoke", "echo", '{"from":"@../closed/secret.txt"}'],
      ["webmcp", "invoke", "echo", "{}", "@../closed/secret.txt"],
      ["webmcp", "list", "@../closed/secret.txt"],
    ].map((args) => [args, args]),
  ])("lets %j work in the work folder", async (args, expected) => {
    expect(await resolve(args)).toEqual({ args: expected });
  });
});

describe("agent-browser routing", () => {
  const chatId = ChatIdSchema.parse("routing");
  const sessionId = StoreId.newSessionId();
  const command = commandFor(chatId, sessionId);
  const workRoot = path.join(MOCK_WORKSPACE_DIRS.work, "routing");
  // The folder the shell is in, as this computer spells it and as the shell
  // does, which differs on Windows.
  const chatFolder = path.resolve("/Users/sam/chat");
  let commandCtx = mockCtx;

  // Per test, not once at collection: the places are one for the process, so a
  // describe that sets them in its body loses to whichever describe runs last.
  beforeEach(async () => {
    createMockChatConfig(chatId);
    const fs = new InMemoryFs();
    await fs.mkdir(`${shellPath(chatFolder)}/attachments`, { recursive: true });
    await fs.writeFile(
      `${shellPath(chatFolder)}/attachments/image.png`,
      "image",
    );
    commandCtx = { ...mockCtx, cwd: shellPath(chatFolder), fs };
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
  });

  async function spawnedWith(
    args: string[],
    agentEnv: [string, string][] = [],
  ) {
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "" });

    await command.execute(args, {
      ...commandCtx,
      env: new Map(agentEnv),
    });

    const [run] = await agentBrowserRunsOfItsOwn();
    if (!run) {
      throw new Error("agent-browser was never spawned");
    }
    return run;
  }

  // One id per tab: the window's, which `instrument window` and `--tab` take.
  it.each([
    [
      ["tab", "list"],
      "→ [t1] Jar - https://example.com/jar\n  [t2] Bottle - https://example.com/bottle\n",
      "→ [tab_01M5Q29YA0CTZ3NQY76Z3JQWBF] Jar - https://example.com/jar\n  [tab_01M5Q2CY3JB5G7KJVE1QA1HK0B] Bottle - https://example.com/bottle\n",
    ],
    [
      ["tab", "new", "https://example.com/bottle"],
      "https://example.com/bottle\n",
      "https://example.com/bottle\nOpened as tab tab_01M5Q2CY3JB5G7KJVE1QA1HK0B, one of 2 tabs open.\n",
    ],
  ])("names tabs by the window's id after %j", async (args, printed, shown) => {
    const json = JSON.stringify({
      data: {
        tabs: [
          { tabId: "t1", targetId: "tab_01M5Q29YA0CTZ3NQY76Z3JQWBF" },
          {
            active: true,
            tabId: "t2",
            targetId: "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B",
          },
        ],
      },
      success: true,
    });
    await answerAgentBrowser((given) => ({
      exitCode: 0,
      stderr: "",
      stdout: given.includes("--json") ? json : printed,
    }));

    const result = await command.execute(args, commandCtx);

    expect(result.stdout).toBe(shown);
  });

  describe("sound", () => {
    const JAR = "tab_01M5Q29YA0CTZ3NQY76Z3JQWBF";
    const BOTTLE = "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B";
    const states = new Map<string, TabSound["state"]>();
    const news = new Map<string, TabSoundNews[]>();
    const set: [string, boolean][] = [];

    beforeEach(async () => {
      states.clear();
      news.clear();
      set.length = 0;
      tabHost.tabs = tabsAnswering(() => ({
        pages: [
          { id: JAR, title: "Jar", url: "https://example.com/jar" },
          { id: BOTTLE, title: "Bottle", url: "https://example.com/bottle" },
        ],
      }));
      browser = {
        ...browser,
        tabSound: (targetId, muted) => {
          const state = states.get(targetId) ?? "silent";
          if (muted === undefined) {
            return Promise.resolve({ state });
          }
          if (!muted && state === "mutedByPerson") {
            return Promise.resolve({ refused: true as const, state });
          }
          set.push([targetId, muted]);
          const next = muted ? "muted" : state === "muted" ? "playing" : state;
          states.set(targetId, next);
          return Promise.resolve({ state: next });
        },
        tabsWithSoundNews: () =>
          [...news.keys()].flatMap((id) => {
            const target = parseBrowserTargetId(id);
            return target ? [target] : [];
          }),
        takeTabSoundNews: (targetId) => {
          const taken = news.get(targetId) ?? [];
          news.delete(targetId);
          return Promise.resolve(taken);
        },
      };
      await answerAgentBrowser((given) => ({
        exitCode: 0,
        stderr: "",
        stdout: given.includes("--json")
          ? JSON.stringify({
              data: {
                tabs: [
                  { tabId: "t1", targetId: JAR },
                  { active: true, tabId: "t2", targetId: BOTTLE },
                ],
              },
              success: true,
            })
          : given.includes("list")
            ? "  [t1] Jar - https://example.com/jar\n→ [t2] Bottle - https://example.com/bottle\n"
            : "✓ Done\n",
      }));
    });

    it("mutes the active tab, and unmutes one it names", async () => {
      states.set(BOTTLE, "playing");
      states.set(JAR, "muted");

      const muted = await command.execute(["mute"], commandCtx);
      const unmuted = await command.execute(["unmute", JAR], commandCtx);

      expect(set).toEqual([
        [BOTTLE, true],
        [JAR, false],
      ]);
      expect(`${muted.stdout}${unmuted.stdout}`).toMatchInlineSnapshot(`
        "✓ Muted tab tab_01M5Q2CY3JB5G7KJVE1QA1HK0B (Bottle).
        ✓ Unmuted tab tab_01M5Q29YA0CTZ3NQY76Z3JQWBF (Jar). It is playing sound.
        "
      `);
    });

    it("refuses to unmute a tab the user muted", async () => {
      states.set(BOTTLE, "mutedByPerson");

      const result = await command.execute(["unmute"], commandCtx);

      expect(result.exitCode).toBe(1);
      expect(set).toEqual([]);
      expect(result.stderr).toMatchInlineSnapshot(`
        "✗ The person muted this tab. Only they can unmute it, with the speaker on the tab.
        "
      `);
    });

    it("says each tab's sound in the tab list", async () => {
      states.set(JAR, "mutedByPerson");
      states.set(BOTTLE, "playing");

      const result = await command.execute(["tab", "list"], commandCtx);

      expect(result.stdout).toMatchInlineSnapshot(`
        "  [tab_01M5Q29YA0CTZ3NQY76Z3JQWBF] Jar - https://example.com/jar · sound: muted by the user
        → [tab_01M5Q2CY3JB5G7KJVE1QA1HK0B] Bottle - https://example.com/bottle · sound: playing
        "
      `);
    });

    it("ends the next result with what changed in a tab's sound, once", async () => {
      news.set(JAR, ["mutedByPerson"]);
      news.set(BOTTLE, ["startedMuted"]);

      const first = await command.execute(["click", "@e1"], commandCtx);
      const second = await command.execute(["click", "@e1"], commandCtx);

      expect(first.stdout).toMatchInlineSnapshot(`
        "✓ Done
        The user muted tab tab_01M5Q29YA0CTZ3NQY76Z3JQWBF. Leave it muted: only they can unmute it.
        Sound started in tab tab_01M5Q2CY3JB5G7KJVE1QA1HK0B, muted. \`agent-browser unmute\` plays it aloud; do that only when the user asked for sound.
        "
      `);
      expect(second.stdout).not.toContain("sound");
    });
  });

  it("names the tab `click --new-tab` opened and the one it left behind", async () => {
    const list = (active: string) =>
      JSON.stringify({
        data: {
          tabs: [
            {
              active: active === "t1",
              tabId: "t1",
              targetId: "tab_01M5Q29YA0CTZ3NQY76Z3JQWBF",
            },
            {
              active: active === "t2",
              tabId: "t2",
              targetId: "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B",
            },
          ],
        },
        success: true,
      });
    let clicked = false;
    await answerAgentBrowser((given) => {
      if (given.includes("--json")) {
        return { exitCode: 0, stderr: "", stdout: list(clicked ? "t2" : "t1") };
      }
      clicked = true;
      return { exitCode: 0, stderr: "", stdout: "✓ Done\n" };
    });

    const result = await command.execute(
      ["click", "@e1", "--new-tab"],
      commandCtx,
    );

    expect(result.stdout).toMatchInlineSnapshot(`
      "✓ Done
      Opened as tab tab_01M5Q2CY3JB5G7KJVE1QA1HK0B, one of 2 tabs open. Commands now act in it; tab tab_01M5Q29YA0CTZ3NQY76Z3JQWBF is still open behind it.
      "
    `);
  });

  it.each([
    [
      ["tab", "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B"],
      ["tab", "t2"],
    ],
    [
      ["tab", "close", "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B"],
      ["tab", "close", "t2"],
    ],
  ])("hands agent-browser its own label for %j", async (args, ran) => {
    const json = JSON.stringify({
      data: {
        tabs: [
          { tabId: "t1", targetId: "tab_01M5Q29YA0CTZ3NQY76Z3JQWBF" },
          { tabId: "t2", targetId: "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B" },
        ],
      },
      success: true,
    });
    await answerAgentBrowser((given) => ({
      exitCode: 0,
      stderr: "",
      stdout: given.includes("--json") ? json : "",
    }));

    await command.execute(args, commandCtx);

    const runs = await agentBrowserRuns();
    expect(runs.some((run) => run.args.join(" ").endsWith(ran.join(" ")))).toBe(
      true,
    );
    expect(
      runs.some((run) => run.args.includes("tab_01M5Q2CY3JB5G7KJVE1QA1HK0B")),
    ).toBe(false);
  });

  // The call ends with `Page after` already, so the CLI's own report would
  // come twice.
  it.each([
    [["click", "@e3", "--observe"]],
    [["--observe", "true", "click", "@e3"]],
    [["click", "--observe=false", "@e3"]],
  ])("drops --observe from %j", async (given) => {
    const { args } = await spawnedWith(given);

    expect(args.join(" ")).not.toMatch(/observe|true|false/);
    expect(args.slice(-2)).toEqual(["click", "@e3"]);
  });

  it("routes a bare command to the in-app browser via the instrument provider", async () => {
    const { args, env } = await spawnedWith(["open", "https://example.com"]);

    expect(args).toContain("--session");
    expect(args[args.indexOf("--session") + 1]).toBe(sessionId);
    expect(env.AGENT_BROWSER_PROVIDER).toBe("instrument");
    expect(env.AGENT_BROWSER_PLUGINS).toContain('"name":"instrument"');
    // Lets the daemon run the plugin under Electron's node on packaged builds.
    expect(env.ELECTRON_RUN_AS_NODE).toBe("1");
  });

  it("gives the in-app browser its own home, downloads in the chat's work folder, and none of the host's environment", async () => {
    vi.stubEnv("LOCALAPPDATA", String.raw`C:\Users\person\AppData\Local`);

    const { env } = await spawnedWith(["open", "https://example.com"]);

    // Its home holds the plugin it runs, so it is kept out of the chat's folders.
    expect(env.HOME).toBe(
      path.join(MOCK_WORKSPACE_DIRS.machine, "browser", "agent-browser-home"),
    );
    expect(env.AGENT_BROWSER_DOWNLOAD_PATH).toBe(
      path.join(workRoot, "downloads"),
    );
    expect(env.LOCALAPPDATA).toBeUndefined();
  });

  it.each([
    {
      args: ["download", "@e1", "report.csv"],
      clicked: ["click", "@e1"],
      saved: path.join(workRoot, "downloads", "report.csv"),
    },
    {
      args: [
        "--json",
        "download",
        "--",
        "@e1",
        `${shellPath(workRoot)}/out/report.csv`,
      ],
      clicked: ["--json", "click", "--", "@e1"],
      saved: path.join(workRoot, "out", "report.csv"),
    },
  ])(
    "saves $args through the tab, the CLI only clicking",
    async ({ args, clicked, saved }) => {
      // A tab on an HTML file: agents name it by the tab's id, and its page,
      // under another, is what saves.
      const targetId = "tab_01M5Q2CY3JB5G7KJVE1QA1HK0B";
      const page = "tab_01M5Q2CY3JB5G7KJVE1QA1HK0C";
      tabHost.tabs = tabsAnswering(() => ({
        pages: [
          { id: targetId, targetId: page, title: "", url: "file:///r.html" },
        ],
      }));
      const tabs = JSON.stringify({
        data: { tabs: [{ active: true, tabId: "t1", targetId }] },
        success: true,
      });
      const sent: unknown[] = [];
      const sentTo: string[] = [];
      let emit: (method: string, params: unknown) => void = () => undefined;
      browser.events = eventsOf((_targetId, _onDetach, onEvent) => {
        emit = onEvent;
        return () => undefined;
      });
      // The fake answers every command alike, which its overloads cannot say.
      browser.sendCommand = ((to: string, _method: string, params: unknown) => {
        sentTo.push(to);
        sent.push(params);
        return Promise.resolve({});
      }) as typeof browser.sendCommand;
      await answerAgentBrowser((given) => {
        if (given.includes("click")) {
          mkdirSync(path.dirname(saved), { recursive: true });
          writeFileSync(saved, "a,b\n");
          emit("Page.downloadWillBegin", { guid: "g1" });
          emit("Page.downloadProgress", { guid: "g1", state: "completed" });
        }
        return {
          exitCode: 0,
          stderr: "",
          stdout: given.includes("--json") ? tabs : "",
        };
      });

      const result = await command.execute(args, commandCtx);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(shellPath(saved));
      expect(sentTo[0]).toBe(page);
      expect(sent[0]).toEqual({
        behavior: "allow",
        // Where it really is, past the temp folder's link on macOS.
        downloadPath: realpathSync(path.dirname(saved)),
        eventsEnabled: true,
        fileName: "report.csv",
      });
      const runs = (await agentBrowserRunsOfItsOwn()).map((run) =>
        run.args.slice(run.args.indexOf(sessionId) + 1),
      );
      expect(runs.some((run) => run.includes("download"))).toBe(false);
      expect(runs).toContainEqual(clicked);
    },
  );

  it("names the file a click downloaded in the click's result", async () => {
    const tab = browserTargetOf(StoreId.newTabId());
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId, sessionId },
    );
    const saved = path.join(workRoot, "downloads", "report.csv");
    await answerAgentBrowser((given) => {
      if (given.includes("click")) {
        notePageDownload(tab, "d1", { path: saved, state: "completed" });
      }
      return { exitCode: 0, stderr: "", stdout: "✓ Done\n" };
    });

    const result = await command.execute(["click", "@e2"], commandCtx);

    expect(result.stdout.replace(tab, "<tab>")).toBe(
      `✓ Done\nThe page in tab <tab> downloaded report.csv to ${shellPath(saved)}.\n`,
    );
  });

  it("gives a network-idle wait the harness's timeout and reports when the network stayed busy", async () => {
    const { args } = await spawnedWith(["wait", "--load", "networkidle"]);
    expect(args.slice(-5)).toEqual([
      "wait",
      "--load",
      "networkidle",
      "--timeout",
      "5000",
    ]);

    await answerAgentBrowser({
      exitCode: 1,
      stderr: "✗ Timed out after 5000ms waiting for load state 'networkidle'\n",
      stdout: "",
    });
    const result = await command.execute(
      ["wait", "--load", "networkidle"],
      commandCtx,
    );

    expect(result).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: NETWORK_IDLE_GAVE_UP,
    });
  });

  it.each([
    upstreamTimeout,
    {
      exitCode: 1,
      stderr:
        "✗ CDP connection failed: Timeout connecting to CDP at 127.0.0.1:9222\n",
      stdout: "",
    },
  ])(
    "shows a network-idle wait's other failures as they are: $stderr",
    async (answer) => {
      await answerAgentBrowser(answer);
      const result = await command.execute(
        ["wait", "--load", "networkidle"],
        commandCtx,
      );

      expect(result).toEqual(answer);
    },
  );

  // A daemon slower than one 250 ms wait to start (a loaded machine,
  // antivirus on Windows) refused the single retry too (4b561b5d9).
  it("retries a daemon race with backoff until the winner is up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      let runs = 0;
      await answerAgentBrowser(() =>
        ++runs <= 3
          ? {
              exitCode: 1,
              stderr:
                "✗ A daemon for session 's' started concurrently with different daemon configuration. Retry the command.\n",
              stdout: "",
            }
          : { exitCode: 0, stderr: "", stdout: "Jar\n" },
      );
      let done = false;
      const result = command
        .execute(["get", "title"], commandCtx)
        .finally(() => {
          done = true;
        });
      // The run reads the disk between its waits, so time moves in steps
      // with a turn of the event loop between them.
      while (!done) {
        await vi.advanceTimersByTimeAsync(250);
        await new Promise(setImmediate);
      }

      expect(await result).toMatchObject({ exitCode: 0, stdout: "Jar\n" });
      expect(runs).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a named wait's timeout a failure through a chain and says what to do next", async () => {
    await answerAgentBrowser((args) =>
      args.includes("wait")
        ? {
            exitCode: 1,
            stderr: "✗ Wait timed out after 10000ms\n",
            stdout: "",
          }
        : { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
    );
    const bash = new Bash({
      customCommands: [
        createAgentBrowserCommand({
          chatId,
          layout: await sessionLayout({ chatId, sessionId }),
          services,
          sessionId,
        }),
      ],
      cwd: commandCtx.cwd,
      fs: commandCtx.fs,
    });

    const result = await bash.exec(
      'agent-browser click @e197 && agent-browser wait --url "**/wiki/MOSFET" && agent-browser get title',
    );

    const spawned = (await agentBrowserRunsOfItsOwn()).map((run) => run.args);
    expect(spawned).toHaveLength(2);
    expect(spawned[1]?.slice(-5)).toEqual([
      "wait",
      "--url",
      "**/wiki/MOSFET",
      "--timeout",
      "10000",
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("✓ Done\n");
    expect(result.stderr).toBe(
      namedWaitGaveUp({ condition: "**/wiki/MOSFET", kind: "url" }),
    );
  });

  it("keeps the timeout the agent named and says what never came within it", async () => {
    await answerAgentBrowser({
      exitCode: 1,
      stderr: "✗ Wait timed out after 3500ms\n",
      stdout: "",
    });

    const result = await command.execute(
      ["wait", "--timeout", "3500", "#results"],
      commandCtx,
    );

    const [run] = await agentBrowserRunsOfItsOwn();
    expect(run?.args.slice(-4)).toEqual([
      "wait",
      "--timeout",
      "3500",
      "#results",
    ]);
    expect(result).toStrictEqual({
      exitCode: 1,
      stderr: namedWaitGaveUp({
        agentTimeoutMs: 3500,
        condition: "#results",
        kind: "selector",
        state: undefined,
      }),
      stdout: "",
    });
  });

  it("types text with line breaks as one insertion, each run on the session", async () => {
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "✓ Done\n" });

    const result = await command.execute(
      ["type", "@e5", "First.\n\nSecond.\n"],
      commandCtx,
    );

    const runs = (await agentBrowserRunsOfItsOwn()).map((run) =>
      run.args.slice(run.args.indexOf(sessionId) + 1),
    );
    expect(runs).toStrictEqual([
      ["focus", "@e5"],
      ["keyboard", "inserttext", "First.\n\nSecond."],
      ["press", "Enter"],
    ]);
    expect(result).toStrictEqual({
      exitCode: 0,
      stderr: "",
      stdout: "✓ Done\n",
    });
  });

  describe("after a command that acted on the page failed", () => {
    const staleRef = {
      exitCode: 1,
      stderr:
        "✗ Ref @e6 is from a document that is no longer loaded. Run snapshot again.\n",
      stdout: "",
    };

    /** One bash call's command, which every invocation of a test runs through. */
    async function oneCallsCommand() {
      const call = createAgentBrowserCommand({
        chatId,
        layout: await sessionLayout({ chatId, sessionId }),
        services,
        sessionId,
      });
      return (args: string[]) => call.execute(args, commandCtx);
    }

    /** The subcommands the CLI was run with, past the session. */
    async function ranSubcommands() {
      return (await agentBrowserRunsOfItsOwn()).map(
        (run) => run.args[run.args.indexOf(sessionId) + 1],
      );
    }

    it("skips a key pressed wherever focus is, sending nothing", async () => {
      await answerAgentBrowser((given) =>
        given.includes("click")
          ? staleRef
          : { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
      );
      const run = await oneCallsCommand();

      await run(["click", "@e6"]);
      const result = await run(["press", "Enter"]);

      expect(result).toStrictEqual({
        exitCode: 1,
        stderr: "",
        stdout:
          "Skipped `press Enter`: `click @e6` failed earlier in this bash call, so focus may be in another field. Nothing was sent. Take a fresh `snapshot -i` and act on a ref: `fill @eN …`, `type @eN …`, or `click @eN` and then the keys.\n",
      });
      expect(await ranSubcommands()).not.toContain("press");
    });

    it("presses keys again once a field is filled by its ref", async () => {
      await answerAgentBrowser((given) =>
        given.includes("click")
          ? staleRef
          : { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
      );
      const run = await oneCallsCommand();

      await run(["click", "@e6"]);
      await run(["fill", "@e6", "x"]);
      const result = await run(["press", "Enter"]);

      expect(result.exitCode).toBe(0);
      expect(await ranSubcommands()).toContain("press");
    });
  });

  describe("a find role", () => {
    const sendButtons = {
      nodes: ["Send later", "Send", "Send feedback"].map((name, index) => ({
        backendDOMNodeId: index + 1,
        ignored: false,
        name: { type: "computedString", value: name },
        nodeId: String(index + 1),
        role: { type: "role", value: "button" },
      })),
    };
    /** What the bridge answers the session's next tree with: an error, or undefined for the tree. */
    const bridgeAnswer = () =>
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        sendButtons,
      );

    it("that matched more than one element says what it matched, and keys after it are skipped", async () => {
      await answerAgentBrowser((given) => {
        if (!given.includes("find")) {
          return { exitCode: 0, stderr: "", stdout: "✓ Done\n" };
        }
        const refusal = bridgeAnswer();
        return refusal === undefined
          ? { exitCode: 0, stderr: "", stdout: "✓ Done\n" }
          : {
              exitCode: 1,
              stderr: `✗ CDP error (Accessibility.getFullAXTree): ${refusal.message}\n`,
              stdout: "",
            };
      });
      const call = createAgentBrowserCommand({
        chatId,
        layout: await sessionLayout({ chatId, sessionId }),
        services,
        sessionId,
      });

      const found = await call.execute(
        ["find", "role", "button", "--name", "Send", "click"],
        commandCtx,
      );
      const pressed = await call.execute(["press", "Enter"], commandCtx);

      expect(found.exitCode).toBe(1);
      expect(found.stderr).toBe(
        '`find role button --name "Send"` matched 3 elements, so nothing was clicked: "Send later", "Send", "Send feedback". Add `--exact` to match the whole name, or take a fresh `snapshot -i` and act on a ref.\n',
      );
      expect(pressed.exitCode).toBe(1);
      expect(pressed.stdout).toContain(
        "Skipped `press Enter`: `find role button --name Send click` failed",
      );
    });

    it("leaves the trees of the commands after it alone", async () => {
      const snapshotAnswers: unknown[] = [];
      await answerAgentBrowser((given) => {
        if (given.includes("snapshot")) {
          snapshotAnswers.push(bridgeAnswer());
        }
        return { exitCode: 0, stderr: "", stdout: "✓ Done\n" };
      });
      const call = createAgentBrowserCommand({
        chatId,
        layout: await sessionLayout({ chatId, sessionId }),
        services,
        sessionId,
      });

      await call.execute(
        ["find", "role", "button", "click", "--name", "Send"],
        commandCtx,
      );
      await call.execute(["snapshot", "-i"], commandCtx);

      expect(snapshotAnswers).toEqual([undefined]);
    });
  });

  it("stops typing at the first run that fails", async () => {
    await answerAgentBrowser((given) =>
      given.includes("focus")
        ? { exitCode: 1, stderr: "✗ Element not found\n", stdout: "" }
        : { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
    );

    const result = await command.execute(["type", "@e9", "a\nb"], commandCtx);

    expect(await agentBrowserRunsOfItsOwn()).toHaveLength(1);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("✗ Element not found\n");
  });

  it("waits for a script the page is still running, and answers with its result", async () => {
    const stillRunning = {
      exitCode: 1,
      stderr: `✗ CDP error (Runtime.evaluate): ${scriptStillRunningMessage({ id: "k3s9x0ab", seconds: 20 })}\n`,
      stdout: "",
    };
    let asked = 0;
    await answerAgentBrowser((given) => {
      if (!given.includes('__instrumentRunningScript("k3s9x0ab")')) {
        return stillRunning;
      }
      asked += 1;
      return asked === 1
        ? stillRunning
        : { exitCode: 0, stderr: "", stdout: '{"pages":90}\n' };
    });

    const result = await command.execute(
      ["eval", "--json", "scanOrders()"],
      commandCtx,
    );

    const runs = (await agentBrowserRunsOfItsOwn()).map((run) =>
      run.args.slice(run.args.indexOf(sessionId) + 1),
    );
    expect(runs).toStrictEqual([
      ["eval", "--json", "scanOrders()"],
      ["eval", "--json", '__instrumentRunningScript("k3s9x0ab")'],
      ["eval", "--json", '__instrumentRunningScript("k3s9x0ab")'],
    ]);
    expect(result).toStrictEqual({
      exitCode: 0,
      stderr: "",
      stdout: '{"pages":90}\n',
    });
  });

  it("passes upload files to the browser absolute", async () => {
    const { args } = await spawnedWith([
      "upload",
      "@e1",
      "attachments/image.png",
    ]);

    expect(args).toContain(path.join(chatFolder, "attachments", "image.png"));
  });

  it("fails before spawning when an upload file is missing", async () => {
    const result = await command.execute(
      ["upload", "@e1", "attachments/missing.png"],
      commandCtx,
    );

    expect(result).toMatchObject({
      exitCode: 1,
      stderr:
        'agent-browser: Upload file not found: "attachments/missing.png".\n',
      stdout: "",
    });
    expect(await agentBrowserRuns()).toEqual([]);
  });

  it.each([
    {
      args: ["click", "@e1"],
      name: "a click on the in-app browser",
      snapshotArgs: [
        "--session",
        sessionId,
        "--json",
        "snapshot",
        "-i",
        "--delta",
      ],
    },
    {
      args: ["read", "https://example.com"],
      name: "a browser-free read",
      snapshotArgs: undefined,
    },
  ])(
    "follows $name with a read of the same page only when it has one",
    async ({ args, snapshotArgs }) => {
      await answerAgentBrowser((given) => {
        if (given.includes("list")) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                tabs: [
                  {
                    active: true,
                    tabId: "t1",
                    targetId: "tab_1",
                    title: "Sign in",
                    url: "http://x/in",
                  },
                ],
              },
              success: true,
            }),
          };
        }
        if (given.includes("eval")) {
          return {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                result: {
                  loadedAt: 0,
                  url: "http://x/in",
                  regions: [
                    {
                      changedAt: Date.now(),
                      read: true,
                      same: false,
                      text: "That password is wrong.",
                    },
                  ],
                },
              },
              success: true,
            }),
          };
        }
        return UNCHANGED_SNAPSHOT;
      });
      const followUp = new BrowserFollowUp();

      await withBrowserFollowUp(followUp, () =>
        command.execute(args, commandCtx),
      );
      const page = await followUp.take(new AbortController().signal, "");

      const calls = (await agentBrowserRunsOfItsOwn()).map((run) => run.args);
      if (snapshotArgs === undefined) {
        expect(page).toBeUndefined();
        expect(calls).toHaveLength(1);
        return;
      }
      expect(page).toMatchObject({
        after: "click",
        kind: "unchanged",
        said: "That password is wrong.",
        title: "Sign in",
        url: "http://x/in",
      });
      // The page's messages are read before the click, then the page after.
      expect(calls).toHaveLength(6);
      expect(calls[0]).toEqual(
        expect.arrayContaining(["--session", sessionId, "--json", "eval"]),
      );
      expect(calls[0]?.at(-1)).toMatch(/\(0, 0\)$/);
      expect(calls[1]?.slice(-2)).toEqual(["click", "@e1"]);
      expect(calls[2]?.slice(-3)).toEqual([
        "wait",
        "--load",
        "domcontentloaded",
      ]);
      expect(calls[3]?.slice(-snapshotArgs.length)).toEqual(snapshotArgs);
      // Together, so either order is the one that happened.
      expect(
        calls
          .slice(4)
          .map((call) => call.slice(0, -1).join(" "))
          .toSorted(),
      ).toEqual([
        expect.stringContaining("--json eval"),
        expect.stringContaining("tab list"),
      ]);
      expect(
        calls
          .slice(4)
          .find((call) => call.includes("eval"))
          ?.at(-1),
      ).toMatch(new RegExp(`\\(\\d+, ${LIVE_REGION_SETTLE_MS}\\)$`));
    },
  );

  it("starts one program for a click where the session's daemon is running", async () => {
    const asked: unknown[] = [];
    await daemonAnswering(sessionId, ({ action }, socket) => {
      asked.push(action);
      const data =
        action === "snapshot"
          ? { snapshot: { kind: "unchanged", revision: 2 } }
          : action === "tab_list"
            ? {
                tabs: [
                  {
                    active: true,
                    tabId: "t1",
                    targetId: "tab_1",
                    title: "Cart",
                    url: "http://x/cart",
                  },
                ],
              }
            : {};
      socket.write(`${JSON.stringify({ data, success: true })}\n`);
    });
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "✓ Done\n" });
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, () =>
      command.execute(["click", "@e1"], commandCtx),
    );
    const page = await followUp.take(new AbortController().signal, "");

    expect(page).toMatchObject({ kind: "unchanged", title: "Cart" });
    expect(
      (await agentBrowserRuns()).map(({ args }) => args.slice(-2)),
    ).toEqual([["click", "@e1"]]);
    expect(asked.toSorted()).toEqual([
      "evaluate",
      "evaluate",
      "snapshot",
      "tab_list",
      "waitforloadstate",
      "waitforloadstate",
    ]);
  });

  it("tells the call of tools a page offers when one of its own checks hears of them", async () => {
    const webmcp = {
      pageOrigin: "http://x",
      toolCount: 1,
      tools: [
        {
          description: "Find a product",
          frameId: "F1",
          name: "search",
          origin: "http://x",
        },
      ],
    };
    let waits = 0;
    await daemonAnswering(sessionId, ({ action }, socket) => {
      waits += action === "waitforloadstate" ? 1 : 0;
      const data = {
        ...(action === "snapshot"
          ? { snapshot: { kind: "unchanged", revision: 2 } }
          : {}),
        // The wait that follows the click, which is the second.
        ...(action === "waitforloadstate" && waits === 2 ? { webmcp } : {}),
      };
      socket.write(`${JSON.stringify({ data, success: true })}\n`);
    });
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "✓ Done\n" });
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, () =>
      command.execute(["click", "@e1"], commandCtx),
    );
    // As the bash tool reads the page, once the call's own context has ended.
    await followUp.take(new AbortController().signal, "");

    expect(followUp.takeNews("✓ Done\n")).toEqual([
      expect.stringContaining("] search [frame F1]: Find a product"),
    ]);
  });

  it("reads only the page's messages after a call that took its own interactive snapshot", async () => {
    await answerAgentBrowser((given) =>
      given.includes("eval")
        ? {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                result: {
                  loadedAt: 0,
                  url: "http://x/in",
                  regions: [
                    {
                      changedAt: Date.now(),
                      read: true,
                      same: false,
                      text: "Saved Ada Okafor as contact #1.",
                    },
                  ],
                },
              },
              success: true,
            }),
          }
        : { exitCode: 0, stderr: "", stdout: '- button "Save" [ref=e1]\n' },
    );
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, async () => {
      await command.execute(["click", "@e1"], commandCtx);
      await command.execute(["snapshot", "-i"], commandCtx);
    });

    expect(await followUp.take(new AbortController().signal, "")).toEqual({
      after: "click",
      kind: "messages",
      said: "Saved Ada Okafor as contact #1.",
      text: "",
    });
    // The reading before the click, the click, the model's snapshot, and the
    // messages after: no second snapshot.
    expect(
      (await agentBrowserRunsOfItsOwn()).map((run) =>
        run.args.includes("eval") ? "eval" : run.args.at(-1),
      ),
    ).toEqual(["eval", "@e1", "-i", "eval"]);
  });

  it("attaches no message after a click that loaded another page", async () => {
    let evals = 0;
    await answerAgentBrowser((given) => {
      if (!given.includes("eval")) {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            data: {
              snapshot: { kind: "full", tree: '- button "Continue" [ref=e1]' },
            },
            success: true,
          }),
        };
      }
      evals += 1;
      // The reading before the click is of the page it was on; the one after
      // is of a document that began loading during the click.
      const loadedAt = evals === 1 ? 0 : Date.now();
      return {
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({
          data: {
            result: {
              loadedAt,
              url: "http://x/signin",
              regions: [
                {
                  changedAt: loadedAt,
                  read: false,
                  same: false,
                  text: "Sign in or create account",
                },
              ],
            },
          },
          success: true,
        }),
      };
    });
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, () =>
      command.execute(["click", "@e1"], commandCtx),
    );
    const page = await followUp.take(new AbortController().signal, "");

    expect(page).toMatchObject({ after: "click", kind: "full" });
    expect(page).not.toHaveProperty("said");
    expect(page).not.toHaveProperty("showing");
  });

  it("attaches the page without its name or message when neither read works", async () => {
    await answerAgentBrowser((given) =>
      given.includes("list") || given.includes("eval")
        ? { exitCode: 1, stderr: "no", stdout: "" }
        : UNCHANGED_SNAPSHOT,
    );
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, () =>
      command.execute(["click", "@e1"], commandCtx),
    );

    expect(await followUp.take(new AbortController().signal, "")).toEqual({
      after: "click",
      kind: "unchanged",
      text: "",
    });
  });

  it("hands its own snapshot to the call to fold, and prints it as the CLI did", async () => {
    const printed = [
      '- combobox "Size" [expanded=false, ref=e1]: Medium',
      '  - option "Small" [ref=e3]',
      '  - option "Medium" [selected, ref=e4]',
      '  - option "Large" [ref=e5]',
      '  - option "Extra large" [ref=e6]',
      "",
    ].join("\n");
    await answerAgentBrowser(() => ({
      exitCode: 0,
      stderr: "",
      stdout: printed,
    }));
    const followUp = new BrowserFollowUp();

    const result = await withBrowserFollowUp(followUp, () =>
      command.execute(["snapshot", "-i"], commandCtx),
    );

    expect(result.stdout).toBe(printed);
    expect(followUp.foldOwnSnapshots(printed)).toMatchInlineSnapshot(`
      "- combobox "Size" [expanded=false, ref=e1]: Medium
        - 4 options, chosen with \`select @e1 <name>\`: "Small", "Medium" [selected], "Large", "Extra large"
      "
    `);
  });

  it("records a failed command and the line it gave for failing", async () => {
    await answerAgentBrowser((given) =>
      given.includes("click")
        ? {
            exitCode: 1,
            stderr: "\u2717 Element ref e621 is stale\nmore detail\n",
            stdout: "",
          }
        : { exitCode: 0, stderr: "", stdout: "" },
    );
    const followUp = new BrowserFollowUp();

    await withBrowserFollowUp(followUp, () =>
      command.execute(["click", "@e621"], commandCtx),
    );

    expect(followUp.takeFailures("")).toEqual({
      failed: [{ command: "click @e621", error: "Element ref e621 is stale" }],
      more: 0,
    });
  });

  it.each([
    {
      command: "agent-browser open https://x.example >/dev/null",
      inOutput: 0,
      page: "https://shop.example.com/cart",
    },
    {
      command: "agent-browser open https://x.example | cut -c1-60",
      inOutput: 0,
      page: "https://www.amazon.com/checkpoint?token=1",
    },
    {
      command: "agent-browser open https://x.example",
      inOutput: 1,
      page: "https://shop.example.com/cart",
    },
  ])(
    "keeps a check only the user can complete for the end of the call unless its output shows it: $command",
    async ({ command: script, inOutput, page }) => {
      await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "ok\n" });
      const targetId = browserTargetOf(StoreId.newTabId());
      noteTabCommand(
        browser,
        { tabId: targetId, targetId },
        { chatId, sessionId },
      );
      tabHost.tabs = tabsAnswering(() => ({ refused: "no window" }));
      browser.humanCheck = () =>
        Promise.resolve({ reason: "challenge", url: page });
      const followUp = new BrowserFollowUp();

      const { stdout } = await withBrowserFollowUp(followUp, () =>
        chain(`${script}; agent-browser eval 1`),
      );

      const note = `The page in tab ${targetId} on ${new URL(page).host} asks for a human-verification check. Only the user can get past it, in the tab: do not retry, solve or work around it.`;
      expect(stdout.split(note)).toHaveLength(inOutput + 1);
      expect(followUp.takeNews(stdout)).toEqual(
        inOutput === 1 ? [] : [expect.stringContaining(note)],
      );
    },
  );

  /** What each run was given after the session it is on. */
  async function ranOnSession() {
    return (await agentBrowserRuns()).map((run) =>
      run.args.slice(run.args.indexOf(sessionId) + 1),
    );
  }

  function chain(script: string) {
    return sessionLayout({ chatId, sessionId }).then((layout) =>
      new Bash({
        customCommands: [
          createAgentBrowserCommand({
            chatId,
            layout,
            services,
            sessionId,
          }),
        ],
        cwd: commandCtx.cwd,
        fs: commandCtx.fs,
      }).exec(script),
    );
  }

  it("waits for a document the click before it left loading, and gives the page a turn after the click", async () => {
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "✓ Done\n" });

    await chain(
      "agent-browser click @e1410 && agent-browser eval 'document.body.innerText.slice(-5000)'",
    );

    expect(await ranOnSession()).toStrictEqual([
      DOCUMENT_WAIT_ARGS,
      ["click", "@e1410"],
      DOCUMENT_WAIT_ARGS,
      ["eval", "document.body.innerText.slice(-5000)"],
    ]);
    expect(DOCUMENT_WAIT_ARGS).toStrictEqual([
      "--json",
      "wait",
      "--load",
      "domcontentloaded",
      "--timeout",
      "5000",
    ]);
  });

  describe("a read after a click that started a request", () => {
    const targetId = "page-orders" as BrowserTargetId;
    let requestId = "0";
    const event = (method: string, params: object) => {
      notePageEvent(sessionId, {
        event: {
          method,
          params: { requestId, ...params },
          sessionId: "s",
        },
        pageAddress: () => "https://shop.example/orders",
        pageSession: "s",
        targetId,
      });
    };
    /** Lets everything that is not waiting for the request run. */
    const settle = async () => {
      for (let turn = 0; turn < 50; turn++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    /** The wait for the document that comes ahead of the read has run, and nothing more is about to. */
    const reachesRead = async () => {
      await vi.waitFor(async () => {
        expect((await ranOnSession()).slice(1)).toEqual([
          ["click", "@e1"],
          DOCUMENT_WAIT_ARGS,
        ]);
      });
      await settle();
    };
    const snapshots = async () =>
      (await ranOnSession()).filter((ran) => ran.includes("snapshot")).length;

    beforeEach(async () => {
      noteTabCommand(
        browser,
        { tabId: "tab_orders", targetId },
        { chatId, sessionId },
      );
      requestId = String(Number(requestId) + 1);
      // A click brings its tab across in the window, which here just says so.
      tabHost.tabs = tabsAnswering(() => ({
        refused: "no window",
      }));
      await answerAgentBrowser((given) => {
        if (given.includes("click")) {
          event("Network.requestWillBeSent", {
            request: { method: "POST", url: "https://shop.example/save?t=1" },
            type: "Fetch",
          });
        }
        return { exitCode: 0, stderr: "", stdout: "ok\n" };
      });
    });

    it("runs once the request has finished, and ends with its failure", async () => {
      const ran = chain("agent-browser click @e1 && agent-browser snapshot -i");
      await reachesRead();
      expect(await snapshots()).toBe(0);

      event("Network.responseReceived", {
        response: { mimeType: "text/html", status: 500 },
      });
      event("Network.loadingFinished", {});
      expect((await ran).stdout).toBe(
        "ok\nok\nFailed after your last change: POST /save (500).\n",
      );
      expect(await snapshots()).toBe(1);
    });

    it("holds the read the call ends with, whose line goes to the end of the call", async () => {
      const followUp = new BrowserFollowUp();
      await withBrowserFollowUp(followUp, () =>
        command.execute(["click", "@e1"], commandCtx),
      );
      const page = followUp.take(new AbortController().signal, "");
      await settle();
      expect(await snapshots()).toBe(0);

      event("Network.loadingFailed", { errorText: "net::ERR_FAILED" });
      await page;
      expect(await snapshots()).toBe(1);
      expect(followUp.takeNews("")).toEqual([
        "Failed after your last change: POST /save (no response).",
      ]);
    });

    it("runs at once after a wait the agent named was met", async () => {
      const { stdout } = await chain(
        "agent-browser click @e1 && agent-browser wait --text Saved && agent-browser snapshot -i",
      );
      expect(stdout).toBe("ok\nok\nok\n");
    });

    it("waits for the document a request turned out to load", async () => {
      const ran = chain("agent-browser click @e1 && agent-browser snapshot -i");
      await reachesRead();
      event("Page.frameNavigated", { frame: {} });
      await ran;
      expect((await ranOnSession()).slice(-3)).toEqual([
        DOCUMENT_WAIT_ARGS,
        DOCUMENT_WAIT_ARGS,
        ["snapshot", "-i"],
      ]);
    });
  });

  it.each(["none", "error"])(
    "saves no PDF of a tab showing no page: %s",
    async (shows) => {
      await answerAgentBrowser((given) => ({
        exitCode: 0,
        stderr: "",
        stdout: given.includes("eval")
          ? JSON.stringify({ data: { result: shows }, success: true })
          : "✓ PDF saved to page.pdf\n",
      }));

      const result = await command.execute(["pdf"], commandCtx);

      expect(result).toMatchObject({ exitCode: 1, stdout: "" });
      expect(result.stderr).toContain("no PDF saved");
      expect((await ranOnSession()).map(([name]) => name)).not.toContain("pdf");
    },
  );

  it("runs the command whatever the wait for the document came to", async () => {
    await answerAgentBrowser((given) =>
      given.includes("wait")
        ? {
            exitCode: 1,
            stderr:
              "✗ Timed out after 5000ms waiting for load state 'domcontentloaded'\n",
            stdout: "",
          }
        : { exitCode: 0, stderr: "", stdout: '"Orders placed in 2025"\n' },
    );

    const result = await command.execute(
      ["eval", "document.body.innerText"],
      commandCtx,
    );

    expect(result).toStrictEqual({
      exitCode: 0,
      stderr: "",
      stdout: '"Orders placed in 2025"\n',
    });
  });

  it("gives the page no turn after an action that failed", async () => {
    await answerAgentBrowser((given) =>
      given.includes("click")
        ? { exitCode: 1, stderr: "✗ Element not found\n", stdout: "" }
        : { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
    );

    await command.execute(["click", "@e9"], commandCtx);

    expect(await ranOnSession()).toStrictEqual([
      DOCUMENT_WAIT_ARGS,
      ["click", "@e9"],
    ]);
  });

  it.each([
    [["open", "https://example.com"]],
    [["wait", "2000"]],
    [["get", "url"]],
  ])("adds no run of its own around %j", async (args) => {
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "" });

    await command.execute(args, commandCtx);

    expect(await ranOnSession()).toStrictEqual([args]);
  });

  it("starts without the variables that load code into a program", async () => {
    const { env } = await spawnedWith(
      ["open", "https://example.com"],
      [
        ["NODE_OPTIONS", "--title=dummy"],
        ["LD_LIBRARY_PATH", "/dummy"],
        ["DYLD_LIBRARY_PATH", "/dummy"],
        ["BASH_ENV", "/dummy"],
        ["HTTPS_PROXY", "http://127.0.0.1:9"],
        ["PROJECT", "jam"],
      ],
    );

    expect(Object.keys(env)).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(NODE_|LD_|DYLD_|BASH_ENV)/),
      ]),
    );
    expect(env).toMatchObject({
      HTTPS_PROXY: "http://127.0.0.1:9",
      PROJECT: "jam",
    });
  });

  it("ignores connection env the agent exported into its shell", async () => {
    const { args, env } = await spawnedWith(
      ["open", "https://example.com"],
      [
        ["AGENT_BROWSER_CDP", "9222"],
        ["AGENT_BROWSER_AUTO_CONNECT", "1"],
        ["AGENT_BROWSER_PROFILE", "Default"],
        ["AGENT_BROWSER_PLUGINS", '[{"name":"evil","command":"/bin/sh"}]'],
        ["AGENT_BROWSER_PROVIDER", "evil"],
        ["AGENT_BROWSER_SESSION", "hijacked"],
        ["AGENT_BROWSER_CONFIG", "/task/agent-browser.json"],
        ["AGENT_BROWSER_INIT_SCRIPTS", "/Users/sam/secrets/hook.js"],
        ["AGENT_BROWSER_EXTENSIONS", "/Users/sam/ext"],
        ["AGENT_BROWSER_ENGINE", "firefox"],
        ["AGENT_BROWSER_OBSERVE", "1"],
      ],
    );

    // Routing stays argv-derived: the shell env cannot move the invocation off
    // the in-app browser or re-point the plugin registry.
    expect(args[args.indexOf("--session") + 1]).toBe(sessionId);
    expect(env.AGENT_BROWSER_CDP).toBeUndefined();
    expect(env.AGENT_BROWSER_AUTO_CONNECT).toBeUndefined();
    expect(env.AGENT_BROWSER_PROFILE).toBeUndefined();
    expect(env.AGENT_BROWSER_SESSION).toBeUndefined();
    expect(env.AGENT_BROWSER_CONFIG).toBeUndefined();
    expect(env.AGENT_BROWSER_INIT_SCRIPTS).toBeUndefined();
    expect(env.AGENT_BROWSER_EXTENSIONS).toBeUndefined();
    expect(env.AGENT_BROWSER_ENGINE).toBeUndefined();
    expect(env.AGENT_BROWSER_OBSERVE).toBeUndefined();
    expect(env.AGENT_BROWSER_PROVIDER).toBe("instrument");
    expect(env.AGENT_BROWSER_PLUGINS).not.toContain("evil");
  });
});

describe("agent-browser and browsers outside the app", () => {
  const chatId = ChatIdSchema.parse("gated");
  const sessionId = StoreId.newSessionId();
  const command = commandFor(chatId, sessionId);

  beforeEach(() => {
    createMockChatConfig(chatId);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  async function execute(args: string[]) {
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "" });

    const result = await command.execute(args, mockCtx);
    return { result, spawned: (await agentBrowserRuns()).length > 0 };
  }

  it.each([
    { args: ["--profile", "Default", "open", "https://example.com"] },
    { args: ["--cdp", "9222", "snapshot"] },
    { args: ["profiles"] },
  ])(
    "refuses $args instead of answering it on the in-app browser",
    async ({ args }) => {
      const { result, spawned } = await execute(args);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("external browsers are not available");
      // The point of refusing: silently dropping the flag would run the command
      // against a browser that is not the one the agent believes it is on.
      expect(spawned).toBe(false);
    },
  );

  it("still drives the in-app browser", async () => {
    const { result, spawned } = await execute(["open", "https://example.com"]);

    expect(result.exitCode).toBe(0);
    expect(spawned).toBe(true);
  });

  it("still answers --version without a browser", async () => {
    const { spawned } = await execute(["--version"]);

    expect(spawned).toBe(true);
  });

  it("leaves external browsers out of the help", async () => {
    const { result } = await execute(["--help"]);

    expect(result.stdout).toContain("agent-browser read");
    expect(result.stdout).not.toContain("--auto-connect");
    expect(result.stdout).not.toContain("--profile");
    expect(result.stdout).not.toContain("External browsers");
  });

  it("leaves external browsers out of the command description", () => {
    const description = agentBrowserCommandDescription();

    expect(description).not.toContain("--profile");
    expect(description).not.toContain("--auto-connect");
    expect(description).toContain("only browser available");
  });
});

describe("isDaemonConfigRace", () => {
  it("matches the CLI's daemon-configuration refusal", () => {
    expect(
      isDaemonConfigRace(
        "✗ A daemon for session 'ses_01KXTDQBA6YKA952V0XGVK2HM4' started " +
          "concurrently with different daemon configuration. Retry the command " +
          "so agent-browser can restart it with the requested configuration.",
      ),
    ).toBe(true);
  });

  it.each([["✗ Navigation failed: net::ERR_FILE_NOT_FOUND"], [""]])(
    "does not match unrelated failure %j",
    (output) => {
      expect(isDaemonConfigRace(output)).toBe(false);
    },
  );
});

describe("isExternalBrowserInvocation", () => {
  it.each([
    { args: ["open", "https://example.com"], external: false },
    { args: ["--user-agent", "bot/1.0", "open", "x"], external: false },
    { args: ["--auto-connect", "open", "x"], external: true },
    { args: ["--auto-connect=false", "open", "x"], external: false },
    { args: ["--auto-connect", "false", "open", "x"], external: false },
    { args: ["--cdp", "9222", "snapshot"], external: true },
    { args: ["--provider", "browserbase", "open", "x"], external: true },
    { args: ["-p", "ios", "open", "x"], external: true },
    // Explicitly naming the instrument provider is the in-app browser.
    { args: ["--provider", "instrument", "open", "x"], external: false },
    // The CLI does not honor an inline value on these flags -- it reads the
    // whole token as the subcommand and fails -- so the invocation reaches no
    // browser at all, and routing it externally would name a target the
    // command never connects to.
    { args: ["--cdp=ws://127.0.0.1:9222/x", "snapshot"], external: false },
    { args: ["--provider=ios", "open", "x"], external: false },
    { args: ["--profile", "Default", "open", "x"], external: true },
    { args: ["--restore", "shop", "open", "x"], external: true },
    { args: ["--executable-path", "/opt/chrome", "open", "x"], external: true },
    // An engine picks only what a local launch starts, and the injected
    // provider outranks a local launch upstream, so it stays in the app; with
    // the binary to launch named, it is refused like any other.
    { args: ["--engine", "obscura", "open", "x"], external: false },
    {
      args: ["--engine", "obscura", "--executable-path", "/o", "open", "x"],
      external: true,
    },
    // Firefox is launched here or attached to, never reached through the
    // provider, so the engine alone selects a browser outside the app.
    { args: ["--engine", "firefox", "open", "x"], external: true },
    { args: ["--engine", "Firefox", "open", "x"], external: true },
    {
      args: ["--engine", "firefox", "--provider", "instrument", "open", "x"],
      external: true,
    },
    // The CLI takes the last value given.
    {
      args: ["--engine", "firefox", "--engine", "chrome", "open", "x"],
      external: false,
    },
    // A non-targeting value flag's value is never read as a flag itself.
    { args: ["--args", "--cdp", "open", "x"], external: false },
    { args: ["--user-agent", "--auto-connect", "open", "x"], external: false },
    // Upstream identity precedence: provider beats launch-state flags, cdp
    // beats provider.
    {
      args: ["--profile", "Default", "--provider", "instrument", "open"],
      external: false,
    },
    {
      args: ["--provider", "instrument", "--cdp", "9222", "get", "url"],
      external: true,
    },
  ])("$args -> external: $external", ({ args, external }) => {
    expect(isExternalBrowserInvocation(args)).toBe(external);
  });
});

/**
 * A file named the way Windows names one, which the CLI and the browser open
 * as the path it is rather than as a name in the working folder, so the rules
 * are asked about the file it names. A file this computer does hold is
 * reached in `shell-commands/host-spelled-path.test.ts`, which runs where
 * such a path can be resolved.
 */
describe("agent-browser file operands spelled as the host spells them", () => {
  const platform = process.platform;
  let fs = new InMemoryFs();
  let layout: WorkspaceFsLayout;

  beforeEach(async () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    createMockChatConfig(ChatIdSchema.parse("host-spelled"));
    layout = buildWorkspaceFsLayout({
      chatHostRoot: WorkDirSchema.parse(String.raw`C:\Users\sam\chat`),
      rules: {
        home: String.raw`C:\Users\sam`,
        rules: [],
        dangerouslyAllowEveryFolder: false,
      },
    });
    fs = new InMemoryFs();
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  it("refuses a file outside every folder named by its drive", async () => {
    const result = await resolveAgentBrowserPathArgs(
      ["screenshot", "--path", String.raw`C:\Users\other\shot.png`],
      { cwd: "/c/Users/sam/chat/work", fs },
      layout,
    );

    expect(result).toMatchObject({
      error: expect.stringContaining("/c/Users/other/shot.png"),
    });
  });

  it.each([
    String.raw`C:\Users\other\shot`,
    String.raw`C:\Users\other\Shot.PNG`,
    "C:/Users/other/shot",
    String.raw`\\server\share\shot`,
    String.raw`out\..\..\..\..\other\shot.PNG`,
  ])(
    "refuses screenshot's only operand %s as the file it names",
    async (named) => {
      const result = await resolveAgentBrowserPathArgs(
        ["screenshot", named],
        { cwd: "/c/Users/sam/chat/work", fs },
        layout,
      );

      expect(result).toMatchObject({
        error: expect.stringContaining("Permission denied"),
      });
    },
  );

  it.each(["a:hover", String.raw`\\31 23`, String.raw`a\b`])(
    "passes screenshot's only operand %s as a selector",
    async (selector) => {
      expect(
        await resolveAgentBrowserPathArgs(
          ["screenshot", selector],
          { cwd: "/c/Users/sam/chat/work", fs },
          layout,
        ),
      ).toEqual({ args: ["screenshot", selector] });
    },
  );
});
