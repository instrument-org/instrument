import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { mkdir, readFile } from "node:fs/promises";
import http from "node:http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { isPlainObject } from "radashi";
import { z } from "zod";

import { StoreId } from "../../schemas/store-id";
import { ChatIdSchema } from "../../schemas/chat-id";
import {
  type RecordedAppGuide,
  withAppGuideHandOffs,
} from "../apps/guide-hand-off";
import { recordAppBeside, withAppBesides } from "../apps/kept-files";
import { resetAppPace } from "../apps/app-pace";
import { loadApp } from "../apps/store";
import { createLocalBashEnv } from "../create-bash-env";
import { chatDir } from "../record-folders";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { hostPathOf } from "../workspace-fs-layout";
import { createAppCommand } from "./app";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { seedApp } from "../../test/helpers/seed-app";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";

const apps = createMemoryAppsConfig();

// Whether the model has the app's guide, which the hand-off tests turn off;
// or on for one name; the rest are about what a call prints once it goes out.
const guide = vi.hoisted(() => ({
  handedOver: true as boolean | string,
}));
vi.mock("../apps/guide-hand-off", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../apps/guide-hand-off")>()),
  anyAppGuideHandedOver: (_: unknown, name: string) =>
    guide.handedOver === true || guide.handedOver === name,
  appGuideHandedOver: (_: unknown, name: string) =>
    guide.handedOver === true || guide.handedOver === name,
}));

// The step a look at the app's steps finds undone after a failed call, whose
// own tests are beside it.
const steps = vi.hoisted(() => ({ undone: undefined as string | undefined }));
vi.mock("../apps/app-steps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../apps/app-steps")>()),
  stepUndoneAfterFailedCall: () => Promise.resolve(steps.undone),
}));

vi.mock("../apps/preflight", () => ({
  mcpSignInSupport: vi.fn(() => Promise.resolve("unknown")),
  packageExists: vi.fn(() => Promise.resolve("unknown")),
}));

const chatId = ChatIdSchema.parse("app-call-task");
const slug = "tracker";
// Bytes no text holds, so a picture passed through as text shows.
const PICTURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xfe,
]).toString("base64");
let server: http.Server;
let fs = new InMemoryFs();
/** Whether the server drops the connection on a tool call, as one that did the work and went away. */
let hangsUp = false;
/** The `Retry-After` the next tool calls are refused with as too many, one each. */
let tooMany: string[] = [];
/** The method of every request the server got. */
let asked: string[] = [];

// A real MCP server on loopback, so a call goes through the same client and
// transport it does for a connected app.
beforeAll(async () => {
  server = http.createServer((req, res) => {
    void (async () => {
      const mcp = new McpServer(
        { name: "tracker", version: "1.0.0" },
        {
          instructions:
            "Search\u200B before creating, so issues are not doubled.",
        },
      );
      mcp.registerResource(
        "conventions",
        "tracker://docs/conventions",
        { description: "How issues are named.", mimeType: "text/markdown" },
        (uri) => ({
          contents: [
            { text: "# Conventions\nTitles start with a verb.", uri: uri.href },
          ],
        }),
      );
      mcp.registerTool(
        "issues",
        {
          annotations: { readOnlyHint: true },
          description: "List issues",
          outputSchema: { issues: z.array(z.string()), total: z.number() },
        },
        () => ({
          content: [{ text: "2 issues: one, two", type: "text" }],
          structuredContent: { issues: ["one", "two"], total: 2 },
        }),
      );
      mcp.registerTool("json_text", { description: "JSON as text" }, () => ({
        content: [{ text: '[{"id":1},{"id":2},{"id":3}]', type: "text" }],
      }));
      mcp.registerTool("photo", { description: "One picture" }, () => ({
        content: [
          { data: PICTURE, mimeType: "image/png", type: "image" as const },
        ],
      }));
      mcp.registerTool(
        "shot",
        { description: "Data, words and a picture" },
        () => ({
          content: [
            {
              text: "Edit it at https://edit.example/9",
              type: "text" as const,
            },
            { data: PICTURE, mimeType: "image/png", type: "image" as const },
          ],
          structuredContent: { id: "9" },
        }),
      );
      mcp.registerResource(
        "logo",
        "tracker://logo.png",
        { mimeType: "image/png" },
        (uri) => ({
          contents: [{ blob: PICTURE, mimeType: "image/png", uri: uri.href }],
        }),
      );
      mcp.registerTool("prose", { description: "Plain text" }, () => ({
        content: [{ text: "line one\nline two", type: "text" }],
      }));
      mcp.registerTool("list-labels", { description: "List labels" }, () => ({
        content: [{ text: "bug, idea", type: "text" }],
      }));
      for (const name of ["add-to_list", "add_to-list"]) {
        mcp.registerTool(name, { description: "Add to a list" }, () => ({
          content: [{ text: "added", type: "text" }],
        }));
      }
      mcp.registerTool("broken", { description: "Always refuses" }, () => ({
        content: [{ text: "project is required", type: "text" }],
        isError: true,
      }));
      mcp.registerTool(
        "trash",
        {
          annotations: { destructiveHint: true },
          description: "Move pages to Trash",
          inputSchema: { page_ids: z.array(z.string()) },
        },
        () => ({
          content: [{ text: "Confirm with the user first.", type: "text" }],
          isError: true,
        }),
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const body: unknown =
        chunks.length > 0
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined;
      const method =
        isPlainObject(body) && "method" in body ? String(body.method) : "";
      asked.push(method || (req.method ?? ""));
      const retryAfter = method === "tools/call" ? tooMany.shift() : undefined;
      if (retryAfter !== undefined) {
        res.writeHead(429, { "retry-after": retryAfter });
        res.end("Too many requests.");
        return;
      }
      if (hangsUp && isPlainObject(body) && "method" in body) {
        if (body.method === "tools/call") {
          req.socket.destroy();
          return;
        }
      }
      await transport.handleRequest(req, res, body);
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }

  knowChat(chatId);
  const created = await app(
    "new",
    slug,
    "--name",
    "Tracker",
    "--mcp",
    `http://127.0.0.1:${address.port}/mcp`,
    "--auth",
    "none",
  );
  expect(created.stderr).toBe("");
  expect(created.exitCode).toBe(0);
  const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
  await apps.connections.change(slug, () => ({
    manifestHash,
    status: "connected",
    updatedAt: 1,
  }));
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

beforeEach(async () => {
  guide.handedOver = true;
  steps.undone = undefined;
  hangsUp = false;
  tooMany = [];
  asked = [];
  resetAppPace();
  knowChat(chatId);
  fs = new InMemoryFs();
  await fs.mkdir("/Users/sam/chat", { recursive: true });
});

async function app(...args: string[]) {
  return appIn(StoreId.newSessionId(), ...args);
}

/** Runs the command as the shell does, whose signal aborts once it is done. */
async function appIn(sessionId: StoreId.Session, ...args: string[]) {
  const command = new AbortController();
  const result = await createAppCommand({
    chatId,
    role: "chat",
    services: createMockServices({ ...NO_APP, apps }),
    sessionId,
  }).execute(
    args,
    createCommandContext({
      cwd: "/Users/sam/chat",
      env: new Map<string, string>(),
      fs,
      signal: command.signal,
      stdin: EMPTY_BYTES,
    }),
  );
  command.abort();
  return result;
}

describe("app call --out", () => {
  it("writes a structured result as JSON and prints one line", async () => {
    const result = await app("call", slug, "issues", "--out", "issues.json");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Wrote issues.json: JSON, an object with keys "issues", "total", 56 bytes.
      "
    `);
    expect(
      JSON.parse(await fs.readFile("/Users/sam/chat/issues.json")),
    ).toEqual({
      issues: ["one", "two"],
      total: 2,
    });
  });

  it.each([
    ["json_text", "JSON, an array of 3"],
    ["prose", "text, 2 lines"],
  ])("writes %s's text as the service sent it", async (tool, shape) => {
    const result = await app("call", slug, tool, "--out", "out.txt");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`Wrote out.txt: ${shape},`);
  });

  it("prints a refusal rather than writing it", async () => {
    const result = await app("call", slug, "broken", "--out", "out.json");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("project is required");
    expect(await fs.exists("/Users/sam/chat/out.json")).toBe(false);
  });

  it("prints a structured result as JSON without --out", async () => {
    const result = await app("call", slug, "issues");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      issues: ["one", "two"],
      total: 2,
    });
  });

  it("prints prose as the service sent it", async () => {
    const result = await app("call", slug, "prose");
    expect(result.stdout).toBe("line one\nline two\n");
  });

  it("prints the whole result as JSON with --json", async () => {
    const result = await app("call", slug, "prose", "--json");
    expect(result.stdout).toBe('"line one\\nline two"\n');
  });
});

describe("a file an app sends", () => {
  const savedIn = (text: string) =>
    /saved to (\S+\.png):/.exec(text)?.[1] ?? "";

  it.each([
    ["call", "photo"],
    ["read", "tracker://logo.png"],
  ])("is saved, and named where it was sent by app %s", async (verb, what) => {
    const { stdout } = await app(verb, slug, what);
    expect(await readFile(hostPathOf(savedIn(stdout)), "base64")).toBe(PICTURE);
  });

  it.each([
    ["call", "photo"],
    ["read", "tracker://logo.png"],
  ])("is what --out of app %s writes", async (verb, what) => {
    const { stdout } = await app(verb, slug, what, "--out", "it.png");
    expect(stdout).toBe("Wrote it.png: image/png, 7 bytes.\n");
    expect(
      Buffer.from(await fs.readFileBuffer("/Users/sam/chat/it.png")).toString(
        "base64",
      ),
    ).toBe(PICTURE);
  });

  it("leaves a structured result as data, and is told beside it with the words", async () => {
    const lines: string[] = [];
    const { stdout } = await withAppBesides(lines, () =>
      app("call", slug, "shot"),
    );
    expect(JSON.parse(stdout)).toEqual({ id: "9" });
    expect(await readFile(hostPathOf(savedIn(lines[0] ?? "")), "base64")).toBe(
      PICTURE,
    );
    expect(lines.slice(1)).toEqual([
      "tracker shot also said: Edit it at https://edit.example/9",
    ]);
  });
});

describe("app call tool names", () => {
  // Python can only write a hyphenated tool with underscores as a method.
  it("runs a tool named with underscores for its hyphens", async () => {
    const result = await app("call", slug, "list_labels");
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("bug, idea\n");
  });

  it("refuses a name that two tools fit", async () => {
    const result = await app("call", slug, "add_to_list");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Tool add_to_list not found");
  });
});

describe("app call refusals", () => {
  it("prints the schema where the arguments do not fit it", async () => {
    const result = await app(
      "call",
      slug,
      "trash",
      '{"page_or_database_ids":["a"]}',
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: MCP error -32602: Input validation error: Invalid arguments for tool trash: Invalid input: expected array, received undefined at page_ids
      The arguments do not fit what trash takes (data must have required property 'page_ids'). It takes:
      {
        "type": "object",
        "properties": {
          "page_ids": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "page_ids"
        ],
        "$schema": "http://json-schema.org/draft-07/schema#"
      }
      "
    `);
  });

  it("keeps the schema out where the arguments fit it", async () => {
    const result = await app("call", slug, "trash", '{"page_ids":["a"]}');
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: Confirm with the user first.
      The tool refused the call. If the arguments were the problem, \`instrument app tool tracker trash\` shows the JSON it takes.
      "
    `);
  });

  // The exact words the model reads, kept so review shows a change to them.
  it("says a call whose answer was lost may have gone through", async () => {
    hangsUp = true;
    const result = await app("call", slug, "trash", '{"page_ids":["a"]}');
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: fetch failed
      No answer came back, so trash may have gone through all the same. Check in Tracker whether it did before calling it again.
      "
    `);
  });

  it("leaves that out for a tool the server says only reads", async () => {
    hangsUp = true;
    const result = await app("call", slug, "issues", "{}");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain("may have gone through");
  });

  // The exact words the model reads, kept so review shows a change to them.
  it("names the setup step that is undone again in place of the hint about arguments", async () => {
    steps.undone = "Turn on its server in Tracker’s settings.";
    const result = await app("call", slug, "trash", '{"page_ids":["a"]}');
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: Confirm with the user first.
      The app is no longer set up on this computer. The step undone: "Turn on its server in Tracker’s settings." Ask the user for it with connect_app.
      "
    `);
  });
});

/** The loopback server's port, which changes every run, out of a snapshot. */
function withoutPort(text: string) {
  return text.replaceAll(/127\.0\.0\.1:\d+/g, "127.0.0.1:<port>");
}

describe("the app's guide", () => {
  it("opens the first listing with the guide and the server's words", async () => {
    guide.handedOver = false;
    const result = await app("tools", slug);
    expect(result.stderr).toBe("");
    expect(withoutPort(result.stdout)).toMatchInlineSnapshot(`
      "Reached through its MCP server at http://127.0.0.1:<port>/mcp: \`instrument app tools <slug>\` lists what it can do, \`instrument app call <slug> <tool> '<json>'\` runs one.

      What the Tracker server says about using it:
      <server_instructions>
      Search before creating, so issues are not doubled.
      </server_instructions>

      The server also offers documents: \`instrument app resources tracker\` lists them, \`instrument app read tracker <uri>\` reads one.

      10 tools on tracker. \`instrument app tool tracker <name>\` shows one with the JSON it takes; \`instrument app call tracker <name> '<json>'\` runs it, and in a script \`await instrument.apps["tracker"].<name>({...})\` (Node) or \`instrument.app("tracker").<name>(...)\` (Python) returns it as a value. [read-only] and [destructive] are the server's own marks.
      - issues [read-only]: List issues
      - json_text: JSON as text
      - photo: One picture
      - shot: Data, words and a picture
      - prose: Plain text
      - list-labels: List labels
      - add-to_list: Add to a list
      - add_to-list: Add to a list
      - broken: Always refuses
      - trash [destructive]: Move pages to Trash
      "
    `);
  });

  it("leaves the guide out of a listing once the model has it", async () => {
    const result = await app("tools", slug);
    expect(result.stdout).not.toContain("server_instructions");
  });

  it("sends nothing on a first call the server does not mark as only reading, and hands back the guide", async () => {
    guide.handedOver = false;
    const result = await app("call", slug, "prose");
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
    expect(withoutPort(result.stderr)).toMatchInlineSnapshot(`
      "Not sent (exit 3): before the first request to "tracker", its guide. Read it, then repeat the request. A guide counts as read only where its output is shown: this one, or \`instrument app guide <slug>\` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again.

      Reached through its MCP server at http://127.0.0.1:<port>/mcp: \`instrument app tools <slug>\` lists what it can do, \`instrument app call <slug> <tool> '<json>'\` runs one.

      What the Tracker server says about using it:
      <server_instructions>
      Search before creating, so issues are not doubled.
      </server_instructions>

      The server also offers documents: \`instrument app resources tracker\` lists them, \`instrument app read tracker <uri>\` reads one.
      "
    `);
  });
});

describe("a first call that only reads", () => {
  /** An app on the test's server under a slug no call has been made to, so nothing is known of its tools. */
  async function newApp(name: string, guideText: string) {
    const { manifest } = (await loadApp(slug))._unsafeUnwrap();
    if (manifest.type !== "mcp") {
      throw new Error("Expected an MCP app");
    }
    await seedApp(name, { guide: guideText, name, setup: manifest });
    const { manifestHash } = (await loadApp(name))._unsafeUnwrap();
    await apps.connections.change(name, () => ({
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));
  }

  it("goes out, with the guide beside the answer and counted as read once however many calls are made", async () => {
    await newApp("fresh", "Issues are numbered by season.");
    guide.handedOver = false;
    const besides: string[] = [];
    const handOffs: RecordedAppGuide[] = [];
    const results = await withAppGuideHandOffs(handOffs, () =>
      withAppBesides(besides, async () => {
        recordAppBeside("saved earlier");
        return [
          await app("call", "fresh", "issues"),
          await app("call", "fresh", "issues"),
        ];
      }),
    );
    for (const result of results) {
      expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout)).toEqual({
        issues: ["one", "two"],
        total: 2,
      });
    }
    // Ahead of what was recorded before it, since a long list is cut at its end.
    expect(withoutPort(besides[0] ?? "")).toMatchInlineSnapshot(`
      "The guide to "fresh", whole, as \`instrument app guide\` prints it: it now counts as read, so do not print it again. This call was made before you had it, so check the call against it, and follow it from here on:

      Issues are numbered by season.

      What the fresh server says about using it:
      <server_instructions>
      Search before creating, so issues are not doubled.
      </server_instructions>

      The server also offers documents: \`instrument app resources fresh\` lists them, \`instrument app read fresh <uri>\` reads one."
    `);
    expect(handOffs.map((handOff) => handOff.app)).toEqual([
      "fresh",
      "fresh.tools",
    ]);
  });

  it("is not sent when the guide is too long to show whole", async () => {
    await newApp("wordy", "Name issues by season.\n".repeat(5000));
    guide.handedOver = false;
    asked = [];
    const result = await app("call", "wordy", "issues");
    expect(result.exitCode).toBe(3);
    expect(asked).not.toContain("tools/call");
  });
});

describe("a further server beside an app's own API", () => {
  it("hands over its words alone where the app's guide was read", async () => {
    const { manifest } = (await loadApp(slug))._unsafeUnwrap();
    await seedApp("ledger", {
      guide: "The co-op's books.",
      name: "Ledger",
      setup: {
        auth: { kind: "bearer" },
        test: { path: "/me" },
        type: "api",
        url: "https://api.ledger.example",
      },
    });
    const made = await app(
      "new",
      "ledger.tools",
      "--mcp",
      manifest.type === "mcp" ? manifest.url : "",
      "--auth",
      "none",
    );
    expect(made.stderr).toBe("");
    const { manifestHash } = (await loadApp("ledger.tools"))._unsafeUnwrap();
    await apps.connections.change("ledger.tools", () => ({
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));

    guide.handedOver = "ledger";
    const call = await app("call", "ledger", "prose");
    expect(call.exitCode).toBe(3);
    expect(call.stderr).toContain("What the Ledger server says about using it");
    expect(call.stderr).not.toContain("The co-op's books.");
    guide.handedOver = "ledger.tools";
    const listing = await app("tools", "ledger");
    expect(listing.stdout).toContain("The co-op's books.");
    expect(listing.stdout).not.toContain("What the Ledger server says");
  });
});

describe("app resources and read", () => {
  it("lists the server's documents", async () => {
    const result = await app("resources", slug);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "2 documents on tracker. \`instrument app read tracker <uri>\` reads one.
      - tracker://docs/conventions (conventions, text/markdown): How issues are named.
      - tracker://logo.png (logo, image/png)
      "
    `);
  });

  it("reads one", async () => {
    const result = await app("read", slug, "tracker://docs/conventions");
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "# Conventions
      Titles start with a verb.
      "
    `);
  });
});

describe("app call in a pipeline", () => {
  it("hands jq the service's JSON", async () => {
    await mkdir(chatDir(chatId), { recursive: true });
    const bash = await createLocalBashEnv({
      services: createMockServices({ ...NO_APP, apps }),
      sessionId: StoreId.newSessionId(),
      chatId,
    });
    const result = await bash.exec(
      `instrument app call ${slug} json_text | jq 'length'`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("3\n");
  });
});

describe("node instrument.apps", () => {
  async function script(code: string, id = chatId) {
    await mkdir(chatDir(id), { recursive: true });
    const bash = await createLocalBashEnv({
      services: createMockServices({ ...NO_APP, apps }),
      sessionId: StoreId.newSessionId(),
      chatId: id,
    });
    return bash.exec(`node --input-type=module <<'EOF'
${code}
EOF`);
  }

  it("hands a structured result back as a value", async () => {
    const result = await script(
      `const { issues, total } = await instrument.apps.${slug}.issues({});
console.log(total, issues.join("+"));`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("2 one+two\n");
  });

  it.each([
    ["json_text", "console.log(r.length, r[2].id)", "3 3\n"],
    ["prose", "console.log(typeof r, r.split('\\n').length)", "string 2\n"],
  ])("hands %s's text back parsed where it is JSON", async (tool, use, out) => {
    const result = await script(
      `const r = await instrument.apps["${slug}"].${tool}();
${use}`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(out);
  });

  it("throws a refusal into the script", async () => {
    const result = await script(
      `try { await instrument.apps.${slug}.broken({ project: 1 }); } catch (error) { console.log(error.name, error.message); }`,
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "InstrumentError project is required
      The tool refused the call. If the arguments were the problem, \`instrument app tool tracker broken\` shows the JSON it takes.
      "
    `);
  });
});

describe("app call at the app's pace", () => {
  it("sends a refused call again once the app takes requests", async () => {
    tooMany = ["0"];
    const result = await app("call", slug, "prose");
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe("line one\nline two\n");
    expect(asked.filter((each) => each === "tools/call")).toHaveLength(2);
  });

  // The exact words the model reads, kept so review shows a change to them.
  it("says neither a refused call nor one held back was carried out", async () => {
    tooMany = ["600"];
    const refused = await app("call", slug, "trash", '{"page_ids":["a"]}');
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument app: HTTP 429: Streamable HTTP error: Error POSTing to endpoint: Too many requests.
      The app refused this call because too many requests were sent to it, so nothing was done. Give it time before calling again, and make fewer calls.
      "
    `);
    const held = await app("call", slug, "trash", '{"page_ids":["a"]}');
    expect(held.exitCode).toBe(1);
    expect(held.stderr).toMatchInlineSnapshot(`
      "instrument app: tracker is refusing requests because too many were sent (HTTP 429). This call was not sent, so nothing was done. Try again in 10 minutes.
      "
    `);
    // One that skips the wait goes out all the same.
    const now = await app("call", slug, "prose", "--no-wait");
    expect(now.stdout).toBe("line one\nline two\n");
  });

  it("opens one connection for a session's calls and one more for another's", async () => {
    const sessionId = StoreId.newSessionId();
    await appIn(sessionId, "call", slug, "prose");
    await appIn(sessionId, "call", slug, "issues");
    expect(asked).toEqual([
      "initialize",
      "notifications/initialized",
      ...asked.filter((each) => each.startsWith("tools/")),
    ]);
    await app("call", slug, "prose");
    expect(asked.filter((each) => each === "initialize")).toHaveLength(2);
  });
});
