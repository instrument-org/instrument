import { mkdir } from "node:fs/promises";
import { getCommandNames } from "just-bash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { MAC_APPS } from "./mac-apps/apps";
import { createBashDescription, createLocalBashEnv } from "./create-bash-env";
import { chatDir } from "./record-folders";
import { bundledTextRouteNames } from "./shell-commands/native-text";
import { usePlaces } from "../test/helpers/use-places";
import { workspacePlaces } from "./workspace-places";

describe("createBashDescription", () => {
  // Pinned to a Mac, whose platform adds the most commands of its own, none
  // of which may reach the description.
  beforeEach(() => {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The commands a Mac chat is told it has, by name. Their wording is the
  // prompt's, edited where it is written, so only the set is pinned here.
  // A tool definition is in the prefix a provider caches, so it reads the
  // same on every computer a build runs on.
  it("reads the same on every platform", () => {
    const onMac = createBashDescription();
    vi.stubGlobal("process", { ...process, platform: "win32" });
    expect(createBashDescription()).toBe(onMac);
  });

  it("names the builtins and specialized commands every computer has", () => {
    const description = createBashDescription();
    const named = [
      ...(/^Available commands: (.*)$/m.exec(description)?.[1] ?? "").matchAll(
        /`([^`]+)`/g,
      ),
    ].map((match) => match[1] ?? "");
    const specialized = description
      .slice(description.indexOf("Specialized commands:\n"))
      .split("\n")
      .slice(1)
      // A command's own line is indented; a description's further lines are not.
      .flatMap((line) => /^ {2}(\S.*?) - /.exec(line)?.[1] ?? []);
    // The sentence is written by hand, so each command it names is looked up.
    const provided = new Set<string>([
      ...getCommandNames(),
      ...bundledTextRouteNames(),
    ]);
    expect(named).toContain("grep");
    expect(named.filter((name) => !provided.has(name))).toEqual([]);
    expect(specialized).toMatchInlineSnapshot(`
      [
        "jq",
        "rg",
        "sqlite3",
        "xan",
        "yq",
        "agent-browser",
        "ffmpeg",
        "ffprobe",
        "7z",
        "git",
        "node",
        "darkline",
        "documents",
        "office",
        "speak",
        "pnpm",
        "pnx",
        "uv",
        "python",
        "pip",
        "validate-skill",
        "jobs",
        "fg",
        "kill",
        "instrument task",
        "instrument memory",
        "instrument window",
        "instrument chats",
        "instrument projects",
        "instrument bookmarks",
        "instrument settings",
      ]
    `);
  });

  // One Python, one Node, no npx, and none of the Mac's own commands.
  it.each(["npx", "python-native", "js-exec", "osascript"])(
    "does not advertise %s",
    (name) => {
      expect(createBashDescription()).not.toContain(name);
    },
  );
});

describe("osascript", () => {
  beforeEach(() => {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses AppleScript the agent writes, and names the apps that reach the Mac's own", async () => {
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("osascript-refused"),
    );
    await mkdir(chatDir(chatId), { recursive: true });
    const bash = await createLocalBashEnv({
      chatId,
      services,
      sessionId: StoreId.newSessionId(),
    });
    const result = await bash.exec(
      `osascript -e 'tell application "Notes" to get name of every note'`,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "osascript: AppleScript you write doesn't run here.",
    );
    expect(result.stderr).toContain(
      `${MAC_APPS.map((app) => app.name).join(", ")} are apps`,
    );
  });
});

describe("crontab", () => {
  it("refuses, and names what does run work later", async () => {
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("crontab-refused"),
    );
    await mkdir(chatDir(chatId), { recursive: true });
    const bash = await createLocalBashEnv({
      chatId,
      services,
      sessionId: StoreId.newSessionId(),
    });
    const result = await bash.exec("crontab -l");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("instrument chats schedule");
  });
});

describe("instrument", () => {
  // Off macOS, so the listings hold only Instrument's own commands.
  beforeEach(() => {
    vi.stubGlobal("process", { ...process, platform: "linux" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function shell(name: string, role: "chat" | "task") {
    const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
    await mkdir(chatDir(chatId), { recursive: true });
    return createLocalBashEnv({
      chatId,
      role,
      services,
      sessionId: StoreId.newSessionId(),
    });
  }

  it("lists the chat's own commands, bare or asked for help", async () => {
    const bash = await shell("instrument-chat-help", "chat");
    const bare = await bash.exec("instrument");
    expect(bare.exitCode).toBe(0);
    expect(bare.stdout).toMatchInlineSnapshot(`
      "Usage: instrument <command> ...

        activity   What the user did in this app lately, with names and paths.
        app        Connect services and call their tools.
        bookmarks  The user's bookmarks: list, add, move, rename and remove them.
        chats      The user's chats: their history turn by turn, which need them, and start, message, rename, archive, star, file, mark read or stop them.
        memory     What you keep about the user for every chat.
        message    Mark a message card done once you did what its pressed button says.
        projects   The user's projects: list, create, rename, mark, give folders and instructions to, and delete them.
        question   Take down a question of yours that no longer needs an answer.
        settings   Instrument's own settings: read them, and change them.
        task       Start, message, stop and read your tasks.
        window     What the user sees: list, show, read and close the tabs and tab groups in their windows, or ask for one of theirs.

      \`instrument <command> help\` prints one command's own usage.
      "
    `);
    expect((await bash.exec("instrument help")).stdout).toBe(bare.stdout);
  });

  it("runs a subcommand with the rest of its words", async () => {
    const bash = await shell("instrument-chat-run", "chat");
    const result = await bash.exec("instrument memory help");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: instrument memory <subcommand>");
  });

  it("refuses a command it does not have", async () => {
    const bash = await shell("instrument-unknown", "chat");
    const result = await bash.exec("instrument mail list");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('instrument: unknown command "mail".');
  });

  // The Mac's own apps are apps in Apps, so `instrument` has no words of
  // its own for them. Maps is nobody's data and pictures sorts files, so
  // both are commands.
  it("lists maps, pictures and no Mac app commands on macOS", async () => {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("instrument-mac-apps"),
    );
    await mkdir(chatDir(chatId), { recursive: true });
    usePlaces({
      macHelperBinPath: AbsolutePathSchema.parse("/app/bin/instrument-mac"),
    });
    const bash = await createLocalBashEnv({
      chatId,
      role: "task",
      services,
      sessionId: StoreId.newSessionId(),
    });
    const listed = (await bash.exec("instrument")).stdout
      .split("\n")
      .flatMap((line) => /^ {2}(\S+) /.exec(line)?.[1] ?? []);
    expect(listed).toEqual([
      "activity",
      "app",
      "bookmarks",
      "chats",
      "maps",
      "memory",
      "pictures",
      "projects",
      "settings",
      "task",
      "window",
    ]);
  });

  it("gives a task reading forms of `memory`, `window` and `task`, and says the rest is the chat's", async () => {
    const bash = await shell("instrument-task", "task");
    expect((await bash.exec("instrument")).stdout).toMatchInlineSnapshot(`
      "Usage: instrument <command> ...

        activity   What the user did in this app lately, with names and paths.
        app        Connect services and call their tools.
        bookmarks  The user's bookmarks: list, add, move, rename and remove them.
        chats      The user's chats: their history turn by turn, which need them, and start, message, rename, archive, star, file, mark read or stop them.
        memory     What you keep about the user for every chat.
        projects   The user's projects: list, create, rename, mark, give folders and instructions to, and delete them.
        settings   Instrument's own settings: read them, and change them.
        task       Start, message, stop and read your tasks.
        window     What the user sees: list, show, read and close the tabs and tab groups in their windows, or ask for one of theirs.

      \`instrument <command> help\` prints one command's own usage.
      "
    `);
    const saved = await bash.exec("instrument memory save x <<< 'y'");
    expect(saved.exitCode).toBe(1);
    expect(saved.stderr).toMatchInlineSnapshot(`
      "instrument memory: only the chat saves and forgets memories. Say in your report what the chat should remember or forget.
      "
    `);
    await writeWorkspaceRecord(workspacePlaces().rootDir);
    expect((await bash.exec("instrument memory list")).exitCode).toBe(0);
    const started = await bash.exec("instrument task new --name x <<< 'y'");
    expect(started.exitCode).toBe(1);
    expect(started.stderr).toMatchInlineSnapshot(`
      "instrument task: you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.
      "
    `);
  });
});
