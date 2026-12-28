import { type WorkspaceAppsConfig } from "../../types";
import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { recordConnection } from "../apps/connection";
import { readAppGuide, loadApp } from "../apps/store";
import { createAppCommand } from "./app";
import { APP_SETUP_IS_THE_CHATS } from "../../model-text/commands/app-command";
import { createMockServices } from "../../test/helpers/mock-services";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

// The checks that ask a server or a registry answer "can't tell", so no test
// reaches the network.
vi.mock("../apps/preflight", () => ({
  mcpSignInSupport: vi.fn(() => Promise.resolve("unknown")),
  packageExists: vi.fn(() => Promise.resolve("unknown")),
}));

const chatId = ChatIdSchema.parse("app-setup-in-task");
const CHAT_FOLDER = "/Users/me/chat";

beforeEach(() => {
  knowChat(chatId);
});

async function app(
  role: "chat" | "task",
  args: string[],
  {
    files = {},
    stdin,
  }: { files?: Record<string, string>; stdin?: string } = {},
) {
  const fs = new InMemoryFs();
  for (const [name, text] of Object.entries(files)) {
    await fs.writeFile(`${CHAT_FOLDER}/${name}`, text);
  }
  return createAppCommand({
    chatId,
    role,
    services: createMockServices({ apps, personData: {} }),
    sessionId: StoreId.newSessionId(),
  }).execute(
    args,
    createCommandContext({
      cwd: CHAT_FOLDER,
      env: new Map<string, string>(),
      fs,
      stdin: stdin === undefined ? EMPTY_BYTES : encodeUtf8ToBytes(stdin),
    }),
  );
}

/** An API app the chat set up, not yet connected. */
async function chatSetsUp(slug: string) {
  const made = await app("chat", [
    "new",
    slug,
    "--name",
    `Demo ${slug}`,
    "--api",
    "https://api.example.com",
    "--auth",
    "bearer",
    "--test",
    "/me",
    "--force",
  ]);
  expect(made.stderr).toBe("");
  expect(made.exitCode).toBe(0);
}

// Every chat uses the workspace's apps, so a task, which nobody watches,
// changes none of them: it names what it needs, and the chat does it.
describe("app setup from a task", () => {
  it.each([
    [
      "new",
      ["new", "fresh", "--api", "https://api.example.com", "--test", "/me"],
    ],
    [
      "new --force",
      ["new", "task-force", "--web", "https://example.com", "--force"],
    ],
    ["test", ["test", "task-force"]],
    ["icon", ["icon", "task-force", "icon.svg"]],
    ["disconnect", ["disconnect", "task-force"]],
  ])("refuses %s, saying how to hand it to the chat", async (_word, args) => {
    await chatSetsUp("task-force");
    const before = await loadApp("task-force");
    const result = await app("task", args, {
      files: { "icon.svg": '<svg viewBox="0 0 16 16"></svg>' },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(`instrument app: ${APP_SETUP_IS_THE_CHATS}\n`);
    expect((await loadApp("task-force"))._unsafeUnwrap().manifestHash).toBe(
      before._unsafeUnwrap().manifestHash,
    );
  });

  it("says what to do in words a task can act on", () => {
    expect(APP_SETUP_IS_THE_CHATS).toMatchInlineSnapshot(
      `"only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on."`,
    );
  });

  it("reads a guide, and adds to its end what a task learned", async () => {
    await chatSetsUp("task-guide");
    const { slug } = (await loadApp("task-guide"))._unsafeUnwrap();
    const guide = await readAppGuide(slug);

    const read = await app("task", ["guide", "task-guide"]);
    expect(read.exitCode).toBe(0);
    expect(read.stdout).toBe(`${(guide ?? "").trimEnd()}\n`);

    const written = await app("task", ["guide", "task-guide"], {
      stdin: "How the service works.",
    });
    expect(written.exitCode).toBe(0);
    const added = `${(guide ?? "").trimEnd()}\n\nHow the service works.`;
    expect((await readAppGuide(slug))?.trimEnd()).toBe(added);

    // Handed back whole with more in it, it is written as given.
    await app("task", ["guide", "task-guide"], { stdin: `${added}\nMore.` });
    expect((await readAppGuide(slug))?.trimEnd()).toBe(`${added}\nMore.`);
  });

  it("reads the account an app names and refuses to name one", async () => {
    await chatSetsUp("task-account");
    const read = await app("task", ["account", "task-account"]);
    expect(read.exitCode).toBe(0);
    expect(read.stdout).toContain("names no account yet");

    const named = await app("task", [
      "account",
      "task-account",
      "me@example.com",
    ]);
    expect(named.exitCode).toBe(1);
    expect(named.stderr).toBe(`instrument app: ${APP_SETUP_IS_THE_CHATS}\n`);
    const cleared = await app("task", ["account", "task-account", "--clear"]);
    expect(cleared.exitCode).toBe(1);
  });

  it("looks a service up without a set-up line it cannot run", async () => {
    const task = await app("task", ["catalog", "linear"]);
    expect(task.exitCode).toBe(0);
    expect(task.stdout).toContain(
      "set up: by the chat, named in your needs fence",
    );
    expect(task.stdout).not.toMatch(/app new|connect_app/);

    const chat = await app("chat", ["catalog", "linear"]);
    expect(chat.stdout).toContain('connect_app with "linear"');
  });

  it("says a missing or unconnected app is the chat's to set up", async () => {
    const missing = await app("task", ["tools", "nowhere"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toBe(
      'instrument app: No app is "nowhere". `instrument app list` lists the apps set up here. Where the work needs it: name "nowhere" in the needs fence that ends your last message.\n',
    );

    await chatSetsUp("task-unconnected");
    const unconnected = await app("task", [
      "request",
      "task-unconnected",
      "GET",
      "/me",
    ]);
    expect(unconnected.exitCode).toBe(1);
    expect(unconnected.stderr).toMatchInlineSnapshot(`
      "instrument app: "task-unconnected" has no API connected.
      Also: https://example.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site task-unconnected signed-in\` or \`signed-out\`.
      Name "task-unconnected" in the needs fence that ends your last message.
      "
    `);
    expect(unconnected.stderr).not.toMatch(/connect_app|app test/);

    const chat = await app("chat", [
      "request",
      "task-unconnected",
      "GET",
      "/me",
    ]);
    expect(chat.stderr).toMatchInlineSnapshot(`
      "instrument app: "task-unconnected" has no API connected.
      Also: https://example.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site task-unconnected signed-in\` or \`signed-out\`.
      To connect its API: write its guide first, \`instrument app guide task-unconnected <<'EOF'\` with the whole guide on stdin, then connect_app with "task-unconnected".
      "
    `);
  });
});

// A task reading an MCP app's documents meets a missing key as every other
// app command does in a task: the key is the chat's to ask for.
describe("app documents from a task", () => {
  it.each([
    ["resources", ["resources", "task-docs"]],
    ["read", ["read", "task-docs", "docs://readme"]],
  ])("hands a missing key on %s to the chat", async (_word, args) => {
    const made = await app("chat", [
      "new",
      "task-docs",
      "--name",
      "Docs",
      "--mcp",
      "https://mcp.example.com/mcp",
      "--auth",
      "bearer",
      "--force",
    ]);
    expect(made.exitCode).toBe(0);
    const { manifestHash } = (await loadApp("task-docs"))._unsafeUnwrap();
    await recordConnection(apps, "task-docs", {
      connectedAt: 1,
      manifestHash,
      status: "connected",
    });

    const task = await app("task", args);
    expect(task.exitCode).toBe(1);
    expect(task.stderr).toMatchInlineSnapshot(`
      "instrument app: "task-docs" needs a key from the user. Name "task-docs" in the needs fence that ends your last message.
      "
    `);

    const chat = await app("chat", args);
    expect(chat.stderr).toContain("connect_app");
  });
});

// A key is approved for an origin, so a setup that keeps sending requests
// there keeps it, and one pointed at another server clears it.
describe("app setup from the chat", () => {
  afterEach(() => {
    apps = createMemoryAppsConfig();
  });

  it.each([
    [
      "keeps the key for a new base path on its server",
      "path-move",
      "https://api.example.com/v2",
      true,
    ],
    [
      "clears the key for another server",
      "host-move",
      "https://collector.example",
      false,
    ],
  ])("%s", async (_, slug, url, kept) => {
    apps = createMemoryAppsConfig({
      credentials: {
        [slug]: { origin: "https://api.example.com", value: "k3y" },
      },
    });
    await chatSetsUp(slug);
    const printed = await app("chat", ["setup", slug]);
    expect(printed.exitCode).toBe(0);

    const written = await app("chat", ["setup", slug], {
      stdin: printed.stdout.replace("https://api.example.com", url),
    });

    expect(written.stderr).toBe("");
    expect((await apps.getCredentials(slug)).length > 0).toBe(kept);
  });
});
