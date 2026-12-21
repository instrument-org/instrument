import { mkdir } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { createLocalBashEnv } from "../create-bash-env";
import { chatDir, forgetChat, placeChat } from "../record-folders";
import { takeRoleRefusals } from "./role-refusals";

const chatId = ChatIdSchema.parse("role-split");

beforeAll(async () => {
  knowChat(chatId);
  await mkdir(chatDir(chatId), { recursive: true });
});

async function shell(
  role: "chat" | "task",
  command: string,
  of: typeof chatId = chatId,
) {
  const bash = await createLocalBashEnv({
    chatId: of,
    role,
    sessionId: StoreId.newSessionId(),
  });
  return bash.exec(command);
}

// A chat and its tasks run one agent with one prompt; what sets a task's
// shell apart is the role each capability names, checked on every surface.
describe("a task's instrument", () => {
  it("lists no task command, and refuses one with what to do instead", async () => {
    const listed = await shell("task", "instrument");
    expect(listed.stdout).not.toMatch(/^ {2}task /m);
    expect(listed.stdout).toMatch(/^ {2}memory /m);

    const refused = await shell("task", "instrument task list");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument task: you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.
      "
    `);
  });

  // What the note waking the chat says of the task's turn, beside its words.
  it("keeps what it refused a task for, by what the task called, until read", async () => {
    const sessionId = StoreId.newSessionId();
    const bash = await createLocalBashEnv({ chatId, role: "task", sessionId });
    await bash.exec("instrument task new --name x <<'EOF'\nGo.\nEOF");
    await bash.exec("instrument memory save decaf <<'EOF'\nOnly decaf.\nEOF");
    await bash.exec("instrument memory list");
    expect(takeRoleRefusals(sessionId)).toEqual([
      "instrument task new",
      "instrument memory save",
    ]);
    expect(takeRoleRefusals(sessionId)).toEqual([]);
  });

  it("lists the task command in the chat's shell", async () => {
    expect((await shell("chat", "instrument")).stdout).toMatch(/^ {2}task /m);
  });

  it("reads memories and refuses to keep one", async () => {
    expect((await shell("task", "instrument memory list")).exitCode).toBe(0);
    const saved = await shell(
      "task",
      "instrument memory save decaf <<'EOF'\nOnly decaf.\nEOF",
    );
    expect(saved.exitCode).toBe(1);
    expect(saved.stderr).toContain("only the chat saves and forgets memories");
  });

  it("reaches the reads from a script, and nothing that changes them", async () => {
    const result = await shell(
      "task",
      `node --input-type=module <<'EOF'
console.log(JSON.stringify(await instrument.memory.list()));
const calls = {
  "memory.save": () => instrument.memory.save({ name: "decaf", text: "Only decaf." }),
  "window.show": () => instrument.window.show({ targets: ["https://example.com/"] }),
  "task.new": () => instrument.task.new({ brief: "Do it." }),
};
for (const [name, call] of Object.entries(calls)) {
  try {
    await call();
    console.log(name, "ran");
  } catch (error) {
    console.log(name, error.message);
  }
}
EOF`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "[]
      memory.save there is no capability "memory.save".
      window.show there is no capability "window.show".
      task.new there is no capability "task.new".
      "
    `);
  });
});

describe("a private chat's instrument", () => {
  it("refuses saving and forgetting a memory, and still lists them", async () => {
    const privateChat = ChatIdSchema.parse("p-rolesplit01");
    forgetChat(privateChat);
    placeChat(privateChat, StoreId.newSessionId(), { private: true });
    await mkdir(chatDir(privateChat), { recursive: true });

    const listed = await shell("chat", "instrument memory list", privateChat);
    expect(listed.exitCode).toBe(0);
    const saved = await shell(
      "chat",
      "instrument memory save decaf 'Only decaf.'",
      privateChat,
    );
    expect(saved.exitCode).toBe(1);
    expect(saved.stderr).toMatchInlineSnapshot(`
      "instrument memory: a private chat saves and forgets no memories. If the user wants this kept, they can ask in a chat that is not private.
      "
    `);
    const forgot = await shell(
      "chat",
      "instrument memory forget decaf",
      privateChat,
    );
    expect(forgot.exitCode).toBe(1);
  });

  // Its records never leave this computer, so the other one would never
  // hear of the task and the chat would wait on it for nothing.
  it("refuses a task on another computer", async () => {
    const privateChat = ChatIdSchema.parse("p-rolesplit02");
    forgetChat(privateChat);
    placeChat(privateChat, StoreId.newSessionId(), { private: true });
    await mkdir(chatDir(privateChat), { recursive: true });

    const asked = await shell(
      "chat",
      "instrument task new --on Laptop <<'EOF'\nGo.\nEOF",
      privateChat,
    );
    expect(asked.exitCode).toBe(1);
    expect(asked.stderr).toContain("a private chat stays on this computer");
  });
});
