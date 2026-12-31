import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  createMockChatConfig,
  knowChat,
} from "../../test/helpers/mock-chat-config";
import { writeWorkspaceRecord } from "../../test/helpers/workspace-record";
import { ensureChat } from "../chat/chat-records";
import { ChatWrites } from "../chat-writes";
import { listMemories, memoryDir } from "../memory/store";
import { createMemoryCommand } from "./memory";
import { STUB_TRASH } from "../../test/helpers/stub-trash";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";
import { createMockServices } from "../../test/helpers/mock-services";

const id = ChatIdSchema.parse("memory-command-test");

let chatId: ChatId;
let sessionId: StoreId.Session;
let services: WorkspaceServices;
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "memory-command-test-"));
  await writeWorkspaceRecord(root);
  sessionId = StoreId.newSessionId();
  ({ chatId, services } = createMockChatConfig(id));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
  });
  // The chat's records go in the folder this test's own chats folder gives it.
  knowChat(chatId);
  (
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    })
  )._unsafeUnwrap();
  (
    await ChatWrites.setting(chatId, sessionId, {
      field: "title",
      value: { auto: true, text: "Roofer call" },
    })
  )._unsafeUnwrap();
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

function run(args: string[], stdin = "", role: "chat" | "task" = "chat") {
  return createMemoryCommand({
    chatId: ChatIdSchema.parse(chatId),
    role,
    services,
    sessionId,
  }).execute(
    args,
    createCommandContext({
      cwd: "/Users/sam/chat",
      env: new Map<string, string>(),
      fs: new InMemoryFs(),
      stdin: stdin ? encodeUtf8ToBytes(stdin) : EMPTY_BYTES,
    }),
  );
}

/** A message in the chat: a scheduled run's start, or what the user typed. */
async function arrives(start: "run" | "typed") {
  const messageId = StoreId.newMessageId();
  const made = { createdAt: new Date(), sessionId };
  const metadata = { ...made, id: StoreId.newPartId(), messageId };
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: made,
        parts: [
          start === "typed"
            ? { metadata, state: "done", text: "Thanks", type: "text" }
            : {
                data: {
                  by: "schedule",
                  due: Date.parse("2026-12-30T18:00:00Z"),
                  name: "Every week",
                  timeZone: "America/Denver",
                },
                metadata,
                type: "data-scheduledRun",
              },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
}

describe("the memories the user deleted", () => {
  beforeEach(async () => {
    sessionId = StoreId.newSessionId();
    chatId = await ensureChat(sessionId, "Update memories");
  });

  it("are named under the list in a scheduled run until the user types, and in no other chat", async () => {
    await run(["save", "closed-mondays"], "Your studio is closed on Mondays.");
    await run(["save", "no-stevia"], "No stevia.");
    await run(["forget", "closed-mondays"]);
    const dated = async () =>
      (await run(["list"])).stdout
        .replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z/g, "<minute>")
        .replaceAll(/\d{4}-\d{2}-\d{2}/g, "<day>");
    expect(await dated()).toMatchInlineSnapshot(`
      "1 memory, newest first (instrument memory show <name> for one whole):
        no-stevia  from "Untitled chat" · <day>
          No stevia.
      "
    `);

    await arrives("run");
    expect(await dated()).toMatchInlineSnapshot(`
      "1 memory, newest first (instrument memory show <name> for one whole):
        no-stevia  from "Untitled chat" · <day>
          No stevia.
      Deleted by the user, newest first, by name alone. Don't save what one of these says, under any name, unless the user has said it again since the time beside it:
        closed-mondays  <minute>
      "
    `);
    await run(["forget", "no-stevia"]);
    expect(await dated()).toMatchInlineSnapshot(`
      "Nothing remembered yet. instrument memory save <name> keeps something.
      Deleted by the user, newest first, by name alone. Don't save what one of these says, under any name, unless the user has said it again since the time beside it:
        closed-mondays  <minute>
      "
    `);

    await arrives("typed");
    expect(await dated()).toBe(
      "Nothing remembered yet. instrument memory save <name> keeps something.\n",
    );
  });

  it("stay named after a run saves one under its old name and forgets it", async () => {
    await run(["save", "closed-mondays"], "Your studio is closed on Mondays.");
    await run(["forget", "closed-mondays"]);
    await arrives("run");
    await run(["save", "closed-mondays"], "Your studio is closed on Mondays.");
    expect((await run(["list"])).stdout).not.toContain("Deleted by the user");
    await run(["forget", "closed-mondays"]);

    expect((await run(["list"])).stdout).toMatch(
      /^Nothing remembered yet\..*\nDeleted by the user, .*\n {2}closed-mondays {2}/,
    );
  });
});

describe("memory", () => {
  it("says there is nothing yet", async () => {
    const result = await run(["list"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Nothing remembered yet. instrument memory save <name> keeps something.
      "
    `);
  });

  it.skipIf(process.platform === "win32")(
    "names the memories that can't be read",
    async () => {
      await run(["save", "pacific-time"], "You are on Pacific time.");
      await run(["save", "no-stevia"], "No stevia.");
      const close = (name: string) =>
        fs.chmod(path.join(memoryDir(), `${name}.md`), 0o000);

      await close("no-stevia");
      const listed = await run(["list"]);
      expect(listed.stdout).toMatch(/^1 memory, newest first/);
      expect(listed.stdout).toMatch(
        /\n1 more can't be read right now: no-stevia\n$/,
      );

      await close("pacific-time");
      expect((await run(["list"])).stdout).toBe(
        "2 memories can't be read right now: no-stevia, pacific-time\n",
      );
    },
  );

  it("saves from a heredoc, naming the chat, and lists it", async () => {
    const saved = await run(
      ["save", "pacific-time"],
      "You are on Pacific time and mornings are best for calls.\n",
    );

    expect(saved.exitCode).toBe(0);
    expect(saved.stdout).toBe(
      'Saved "pacific-time": You are on Pacific time and mornings are best for calls.\n',
    );
    const [memory] = await listMemories(memoryDir());
    expect(memory?.chat).toBe(chatId);

    const listed = await run(["list"]);
    expect(listed.stdout).toMatch(
      /^1 memory, newest first \(instrument memory show <name> for one whole\):\n {2}pacific-time {2}from "Roofer call" · \d{4}-\d{2}-\d{2}\n {4}You are on Pacific time and mornings are best for calls\.\n$/,
    );
  });

  it("takes the memory as one argument when nothing is piped", async () => {
    const saved = await run([
      "save",
      "no-stevia",
      "No stevia: it gives you headaches.",
    ]);

    expect(saved.stdout).toBe(
      'Saved "no-stevia": No stevia: it gives you headaches.\n',
    );
  });

  it("refuses a memory with a key in it, and keeps nothing", async () => {
    const key = `sk-ant-api03-${"aB3dE5gH7j".repeat(9)}aBAA`;
    const refused = await run(
      ["save", "anthropic-key"],
      `Anthropic key for the newsletter script: ${key}`,
    );

    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument memory: save: not saved, it has a secret in it (Anthropic key). A memory never keeps a key or password: save the fact without it. A service's key belongs to its app (\`instrument app new\`).
      "
    `);
    expect(await listMemories(memoryDir())).toEqual([]);
  });

  it("names the memories a new one shares its subject with", async () => {
    await run(
      ["save", "obsidian-system-of-record"],
      "Your Obsidian vault is the system of record; voice notes get transcribed into daily notes and the recordings cleared.",
    );
    await run(["save", "pacific-time"], "You are on Pacific time.");
    await run(["save", "no-stevia"], "No stevia: it gives you headaches.");

    const saved = await run(
      ["save", "obsidian-import"],
      "Import Reminders and Just Press Record notes into the dated Obsidian note; keep source recordings.",
    );
    expect(saved.stdout).toMatch(
      /^Saved "obsidian-import": .*\nOther memories on this:\n {2}obsidian-system-of-record {2}from "Roofer call" · \d{4}-\d{2}-\d{2}\n {4}Your Obsidian vault .*\nWhere one of them now says otherwise, correct it \(save to its name\) or forget it\.\n$/,
    );

    const unrelated = await run(["save", "coffee"], "Black coffee, no sugar.");
    expect(unrelated.stdout).toBe('Saved "coffee": Black coffee, no sugar.\n');

    const corrected = await run(
      ["save", "obsidian-import"],
      "Import into the dated Obsidian note and clear the recordings.",
    );
    expect(corrected.stdout).not.toContain("Other memories");
  });

  it("replaces under the same name, and says what it held", async () => {
    await run(["save", "sweetener"], "No stevia.");

    const corrected = await run(
      ["save", "sweetener"],
      "Stevia is fine; sucralose gives you headaches.",
    );

    expect(corrected.stdout).toMatchInlineSnapshot(`
      "Replaced "sweetener" (was: No stevia.): Stevia is fine; sucralose gives you headaches.
      "
    `);
    const listed = await listMemories(memoryDir());
    expect(listed.map((memory) => memory.text)).toEqual([
      "Stevia is fine; sucralose gives you headaches.",
    ]);
  });

  it("shows one whole and forgets it", async () => {
    await run(
      ["save", "answers"],
      "You want the short answer first.\n\nThe reasons after, when they matter.",
    );

    const shown = await run(["show", "answers"]);
    expect(shown.stdout).toMatch(
      /^answers {2}from "Roofer call" · \d{4}-\d{2}-\d{2}\n\nYou want the short answer first\.\n\nThe reasons after, when they matter\.\n$/,
    );

    const forgotten = await run(["forget", "answers"]);
    expect(forgotten.stdout).toBe(
      'Forgot "answers": You want the short answer first.\n',
    );
    expect(await listMemories(memoryDir())).toEqual([]);

    const again = await run(["forget", "answers"]);
    expect(again.exitCode).toBe(1);
    expect(again.stderr).toBe(
      'instrument memory: no memory named "answers". instrument memory list names them.\n',
    );
  });

  it("keeps a memory the Trash refuses and tells the agent to stop rather than move it", async () => {
    await run(["save", "answers"], "You want the short answer first.");
    services = createMockServices({
      ...services,
      trash: {
        ...STUB_TRASH,
        move: () =>
          Promise.reject(
            new Error(
              "“answers.md” couldn’t be moved to the trash because you don’t have permission to access it.",
            ),
          ),
      },
    });

    const forgotten = await run(["forget", "answers"]);
    expect(forgotten.exitCode).toBe(1);
    expect(forgotten.stderr).toMatchInlineSnapshot(`
      "instrument memory: “answers.md” couldn’t be moved to the trash because you don’t have permission to access it.
      The memory is kept. Instrument moves memory files to the Trash itself, so no folder permission fixes this. The user doesn't know forgetting failed. Never move or delete memory files by hand.
      "
    `);
    expect((await listMemories(memoryDir())).map(({ name }) => name)).toEqual([
      "answers",
    ]);
  });

  it("refuses a name that is not a slug, and a save with no text", async () => {
    const badName = await run(["save", "Pacific Time"], "fine");
    expect(badName.exitCode).toBe(1);
    expect(badName.stderr).toMatch(
      /^instrument memory: save: "Pacific Time" is not a name a memory can have\./,
    );

    const noText = await run(["save", "pacific-time"]);
    expect(noText.exitCode).toBe(1);
    expect(noText.stderr).toMatch(
      /^instrument memory: save: the memory is required/,
    );
  });

  // The memory folder sits inside the workspace, and the workspace inside the
  // user's files: a name that walks out of the folder is answered as no
  // memory, and the file it would have reached stays.
  it("neither shows nor forgets a file outside the memory folder", async () => {
    await fs.writeFile(path.join(root, "notes.md"), "Not a memory.\n");

    const shown = await run(["show", "../notes"]);
    expect(shown.exitCode).toBe(1);
    expect(shown.stderr).toBe(
      'instrument memory: no memory named "../notes". instrument memory list names them.\n',
    );

    const forgotten = await run(["forget", "../notes"]);
    expect(forgotten.exitCode).toBe(1);
    expect(await fs.readFile(path.join(root, "notes.md"), "utf8")).toBe(
      "Not a memory.\n",
    );
  });

  it("prints the memories as JSON with --json", async () => {
    await run(["save", "no-stevia"], "You never want stevia.\nIt tastes off.");

    const listed = await run(["list", "--json"]);
    expect(
      JSON.parse(listed.stdout.replaceAll(/\d{4}-\d{2}-\d{2}/g, "<day>")),
    ).toEqual([
      {
        day: "<day>",
        headline: "You never want stevia.",
        learned_in: "Roofer call",
        name: "no-stevia",
      },
    ]);
  });

  it("refuses words beside a memory on stdin, and keeps nothing", async () => {
    const result = await run(["save", "no-stevia", "extra"], "No stevia.");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument memory: unexpected argument "extra" beside the text on stdin. A word with a space in it needs quotes.
      "
    `);
    expect(await listMemories(memoryDir())).toEqual([]);
  });

  it("lists when run bare", async () => {
    const result = await run([]);

    expect(result.stdout).toContain("Nothing remembered yet.");
  });

  it("refuses a subcommand it does not have", async () => {
    const result = await run(["remember", "x"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(
      /^instrument memory: unknown subcommand "remember"\./,
    );
  });

  it("lets a task read memories and keep none", async () => {
    await run(["save", "no-stevia"], "You never want stevia.");

    const shown = await run(["show", "no-stevia"], "", "task");
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("You never want stevia.");
    expect((await run(["list"], "", "task")).exitCode).toBe(0);

    const saved = await run(["save", "decaf"], "Only decaf.", "task");
    const forgot = await run(["forget", "no-stevia"], "", "task");
    expect(saved.exitCode).toBe(1);
    expect(saved.stderr).toMatchInlineSnapshot(`
      "instrument memory: only the chat saves and forgets memories. Say in your report what the chat should remember or forget.
      "
    `);
    expect(forgot.exitCode).toBe(1);
    expect((await run(["list"])).stdout).toContain("no-stevia");
    expect((await run(["list"])).stdout).not.toContain("decaf");
  });
});
