import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Session } from "../../schemas/session";
import { StoreId } from "../../schemas/store-id";
import { ChatIdSchema } from "../../schemas/chat-id";
import { chatFor } from "../../test/helpers/chat-record";
import { AbsolutePathSchema } from "../../schemas/paths";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { seedApp } from "../../test/helpers/seed-app";
import { writeBaseline, writeMessage } from "../../test/helpers/told-history";
import { currentChatApps } from "../chat-app-changes";
import {
  appGuidesShown,
  type RecordedAppGuide,
  withAppGuideHandOffs,
} from "../apps/guide-hand-off";
import { loadApp, writeAppGuide } from "../apps/store";
import { addChildTask } from "../chat/children";
import { ChatWrites } from "../chat-writes";
import { rulesFor } from "../permissions/rules";
import { toolFs } from "../tool-fs";
import { workDir } from "../work-dir";
import { createMemoryAppsConfig } from "../apps/memory-config";
import {
  buildWorkspaceFsLayout,
  hostPathOf,
  shellPath,
} from "../workspace-fs-layout";
import { capabilityContexts } from "../capabilities/context";
import { dispatch } from "../capabilities/dispatch";
import { createAppCommand } from "./app";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

const apps = createMemoryAppsConfig();

// A request's address check resolves the host, so the suite answers DNS.
vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(() =>
      Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
    ),
  },
}));

let chats = 0;
const services: http.Server[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    services.splice(0).map(
      (service) =>
        new Promise((resolve) => {
          service.closeAllConnections();
          service.close(resolve);
        }),
    ),
  );
});

interface Received {
  body: Buffer;
  headers: http.IncomingHttpHeaders;
  url: string;
}

/**
 * A service on this computer that every request in the test goes to in place
 * of its own host, so what is checked is the bytes that went over the wire.
 */
async function serviceAnswering(
  answer: (response: http.ServerResponse) => void = (response) => {
    response.end("{}");
  },
): Promise<Received[]> {
  const received: Received[] = [];
  const service = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        body: Buffer.concat(chunks),
        headers: request.headers,
        url: request.url ?? "",
      });
      answer(response);
    });
  });
  services.push(service);
  await new Promise<void>((resolve) => {
    service.listen(0, "127.0.0.1", resolve);
  });
  const { port } = service.address() as AddressInfo;
  const send = globalThis.fetch;
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) =>
    send(new URL(`${url.pathname}${url.search}`, `http://127.0.0.1:${port}`), {
      ...init,
    }),
  );
  return received;
}

describe("app request and the app's guide", () => {
  let chatId: ReturnType<typeof ChatIdSchema.parse>;
  let sessionId: StoreId.Session;

  beforeEach(async () => {
    chatId = ChatIdSchema.parse(`app-request-guide-${++chats}`);
    sessionId = StoreId.newSessionId();
    knowChat(chatId);
    await chatFor(sessionId, chatId);
  });

  /**
   * One `app` command in a shell call of `session`, recorded as the bash
   * tool records the call: with the guides it handed over whole.
   */
  async function app(
    args: string[],
    {
      session = sessionId,
      model,
      closed,
      onDisk = false,
      fs = new InMemoryFs(),
      stdin = EMPTY_BYTES,
    }: {
      /** A folder the user has not allowed, with `onDisk`. */
      closed?: string;
      fs?: InMemoryFs;
      /** Runs in the chat's own work folder, under its folder rules. */
      onDisk?: boolean;
      /** The canonical id of the model the call answers to. */
      model?: string;
      session?: StoreId.Session;
      stdin?: typeof EMPTY_BYTES;
    } = {},
  ) {
    const recorded: RecordedAppGuide[] = [];
    const layout = onDisk
      ? buildWorkspaceFsLayout({
          chatHostRoot: workDir(chatId),
          ...(closed !== undefined && {
            rules: rulesFor({
              grants: [],
              home: os.tmpdir(),
              settings: {
                apps: [],
                chats: {},
                dangerouslyAllowEveryFolder: false,
                folders: [
                  {
                    addedAt: new Date(),
                    level: "never",
                    path: AbsolutePathSchema.parse(closed),
                  },
                ],
                places: {},
                projects: {},
              },
            }),
          }),
        })
      : undefined;
    const shell = layout && (await toolFs(layout));
    const result = await withAppGuideHandOffs(recorded, () =>
      createAppCommand({
        chatId,
        ...(layout && { layout }),
        model,
        role: "chat",
        services: createMockServices({ models: NO_MODELS, ...NO_APP, apps }),
        sessionId: session,
      }).execute(
        args,
        createCommandContext({
          cwd: layout?.chat.shellRoot ?? "/Users/me/chat",
          env: new Map<string, string>(),
          fs: shell?.fs ?? fs,
          stdin,
        }),
      ),
    );
    const command = `instrument app ${args.join(" ")}`;
    // The bash tool's output: stdout, then stderr.
    const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
    const appGuides = appGuidesShown(recorded, output);
    const messageId = await writeMessage(chatId, session, "assistant", [
      {
        input: { command, yieldMs: 1000 },
        metadata: {
          createdAt: new Date(),
          endedAt: new Date(),
          id: StoreId.newPartId(),
          messageId: StoreId.newMessageId(),
          sessionId: session,
          startedAt: new Date(),
        },
        output: {
          ...(appGuides.length > 0 ? { appGuides } : {}),
          command,
          commands: ["instrument"],
          durationMs: 1,
          exitCode: result.exitCode,
          omittedBytes: 0,
          output,
        },
        state: "output-available",
        toolCallId: `call-${StoreId.newPartId()}`,
        type: "tool-bash",
      },
    ]);
    return { ...result, messageId };
  }

  /** Whether `request` handed the guide over instead of making the request. */
  async function handsOver(
    slug: string,
    options?: Parameters<typeof app>[1],
  ): Promise<boolean> {
    const result = await app(["request", slug, "GET", "/me"], options);
    return result.exitCode === 3;
  }

  /** Draws the session's rollover boundary after `after`, as a rollover does. */
  async function rollOver(
    session: StoreId.Session,
    after: StoreId.Message,
    usableTokens?: number,
    rolloverWindows?: Session.RolloverWindows,
  ) {
    (
      await ChatWrites.rollover({
        after,
        chatId,
        sessionId: session,
        usableTokens,
        windows: rolloverWindows,
      })
    )._unsafeUnwrap();
  }

  async function connectedApiApp(
    slug: string,
    url = "https://api.unknown.invalid/v1",
  ) {
    const made = await app([
      "new",
      slug,
      "--name",
      `Guide ${chats}`,
      "--api",
      url,
      "--test",
      "/me",
      "--auth",
      "none",
    ]);
    expect(made.stderr).toBe("");
    expect(made.exitCode).toBe(0);
    const loaded = (await loadApp(slug))._unsafeUnwrap();
    await apps.connections.change(slug, () => ({
      manifestHash: loaded.manifestHash,
      status: "connected",
      updatedAt: 1,
    }));
    return loaded;
  }

  it("hands the guide over before the session's first request, and not once a call in its window did", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);

    expect(await handsOver(slug)).toBe(true);
    expect(await handsOver(slug)).toBe(false);
  });

  it("sends nothing the first time, printing the guide on stderr and exiting 3", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    await writeAppGuide(
      (await loadApp(slug))._unsafeUnwrap().slug,
      "# Guide\n\nGET /me answers who the key belongs to.",
    );

    const result = await app(["request", slug, "GET", "/me"]);

    expect(result.stdout).toBe("");
    expect(result.exitCode).toBe(3);
    expect(result.stderr.replace(slug, "<slug>")).toMatchInlineSnapshot(`
      "Not sent (exit 3): before the first request to "<slug>", its guide. Read it, then repeat the request. A guide counts as read only where its output is shown: this one, or \`instrument app guide <slug>\` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again.

      # Guide

      GET /me answers who the key belongs to.
      "
    `);
  });

  it("prints a long body whole on stdout, for jq", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const body = JSON.stringify(
      { slides: Array.from({ length: 5000 }, (_, i) => ({ id: `s${i}` })) },
      null,
      2,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(body, {
            headers: { "content-type": "application/json" },
          }),
        ),
      ),
    );

    const result = await app(["request", slug, "POST", "/presentations"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout.endsWith("\n")).toBe(true);
    expect(JSON.parse(result.stdout)).toEqual(JSON.parse(body));
    expect(result.stderr).toMatchInlineSnapshot(`
      "POST https://api.unknown.invalid/v1/presentations -> 200 (application/json)
      "
    `);
  });

  it("saves a file a service answers with, and writes its own bytes to --out", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(new Uint8Array(picture), {
            headers: { "content-type": "image/png" },
          }),
        ),
      ),
    );

    const { stdout } = await app(["request", slug, "GET", "/export"]);
    const saved = /saved to (\S+\.png):/.exec(stdout)?.[1] ?? "";
    expect(await readFile(hostPathOf(saved))).toEqual(picture);

    const fs = new InMemoryFs();
    await app(["request", slug, "GET", "/export", "--out", "it.png"], { fs });
    expect(
      Buffer.from(await fs.readFileBuffer("/Users/me/chat/it.png")),
    ).toEqual(picture);
  });

  it("keeps the whole of a text too long to print, and writes all of it to --out", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const log = `${"x".repeat(4 * 1024 * 1024)}the end`;
    await serviceAnswering((response) => {
      response.setHeader("content-type", "text/plain");
      response.end(log);
    });

    const printed = await app(["request", slug, "GET", "/log"]);
    expect(printed.stdout).not.toContain("the end");
    const saved = /all of it is in (\S+)\]/.exec(printed.stderr)?.[1] ?? "";
    expect((await readFile(hostPathOf(saved), "utf8")) === log).toBe(true);

    const fs = new InMemoryFs();
    await app(["request", slug, "GET", "/log", "--out", "log.txt"], { fs });
    expect((await fs.readFile("/Users/me/chat/log.txt")) === log).toBe(true);
  });

  it("uploads a file in a multipart form, its own bytes, beside text fields", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const received = await serviceAnswering();
    const photo = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0x0a]);
    await mkdir(workDir(chatId), { recursive: true });
    await writeFile(path.join(workDir(chatId), "back porch.png"), photo);

    const result = await app(
      [
        "request",
        slug,
        "POST",
        "/photos",
        "--form",
        "title=Back porch",
        "--form",
        "tag=home",
        "--form",
        "tag=2026",
        "--file",
        "photo=back porch.png",
      ],
      { onDisk: true },
    );

    expect(result.stderr).toContain("-> 200");
    const [request] = received;
    const form = await new Response(new Uint8Array(request?.body ?? []), {
      headers: { "content-type": request?.headers["content-type"] ?? "" },
    }).formData();
    expect(form.get("title")).toBe("Back porch");
    expect(form.getAll("tag")).toEqual(["home", "2026"]);
    const file = form.get("photo") as File;
    expect([file.name, file.type]).toEqual(["back porch.png", "image/png"]);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(photo);
  });

  it("sends a file as the whole body, under its own type or the one given", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const received = await serviceAnswering();
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0x0a]);
    await mkdir(workDir(chatId), { recursive: true });
    await writeFile(path.join(workDir(chatId), "scan.pdf"), bytes);

    const upload = ["request", slug, "PUT", "/scan", "--body-file", "scan.pdf"];
    await app(upload, { onDisk: true });
    await app(
      [...upload, "--header", "Content-Type: application/octet-stream"],
      { onDisk: true },
    );

    expect(received.map(({ body }) => body)).toEqual([bytes, bytes]);
    expect(received.map(({ headers }) => headers["content-type"])).toEqual([
      "application/pdf",
      "application/octet-stream",
    ]);
  });

  it("sends a form with no file URL-encoded, and a repeated param each time", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const received = await serviceAnswering();

    await app([
      "request",
      slug,
      "POST",
      "/customers",
      "--param",
      "expand=a",
      "--param",
      "expand=b",
      "--form",
      "name=Ann & Co",
    ]);

    expect(received[0]?.url).toBe("/v1/customers?expand=a&expand=b");
    expect(received[0]?.headers["content-type"]).toContain(
      "application/x-www-form-urlencoded",
    );
    expect(received[0]?.body.toString()).toBe("name=Ann+%26+Co");
  });

  it("sends nothing for a file the chat may not read, or curl's @ in a text field", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const received = await serviceAnswering();
    await mkdir(workDir(chatId), { recursive: true });
    await writeFile(path.join(workDir(chatId), "notes.txt"), "hello");
    const closed = await mkdtemp(path.join(os.tmpdir(), "closed-"));
    const taxes = path.join(closed, "taxes.pdf");
    await writeFile(taxes, "private");

    const refused = await app(
      ["request", slug, "POST", "/files", "--file", `file=${shellPath(taxes)}`],
      { closed, onDisk: true },
    );
    const at = await app(
      ["request", slug, "POST", "/files", "--form", "file=@notes.txt"],
      { onDisk: true },
    );
    expect(received).toEqual([]);
    expect(refused.stderr).toContain("Permission denied");
    expect(at.stderr).toContain("--file file=notes.txt");

    // Words that only look like one are sent as they are.
    await app(
      ["request", slug, "POST", "/posts", "--form", "text=@everyone hi"],
      { onDisk: true },
    );
    expect(received[0]?.body.toString()).toBe("text=%40everyone+hi");
  });

  it("says where the next page is, which can be asked for as it was given", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const next = "https://api.unknown.invalid/paging/issues?page=2";
    const received = await serviceAnswering((response) => {
      response.setHeader("link", `<${next}>; rel="next"`);
      response.setHeader("set-cookie", "session=1");
      response.end("[]");
    });

    const first = await app(["request", slug, "GET", "/issues"]);
    expect(first.stderr).toContain(`link: <${next}>; rel="next"`);
    const second = await app(["request", slug, "GET", next, "--json"]);
    expect(received[1]?.url).toBe("/paging/issues?page=2");
    expect(JSON.parse(second.stdout)).toMatchObject({
      headers: { link: `<${next}>; rel="next"` },
    });
    expect(second.stdout).not.toContain("session=1");
  });

  it("sends a quoted JSON string with its quotes and prints one back with them", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const fetched = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(
        new Response('"hello"', {
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetched);

    const result = await app(["request", slug, "POST", "/value", '"hello"']);

    expect(fetched.mock.calls[0]?.[1].body).toBe('"hello"');
    expect(result.stdout).toBe('"hello"\n');
  });

  it("hands it over though the session's start listed the app connected", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    await writeBaseline(chatId, sessionId, {
      apps: await currentChatApps(apps),
    });

    expect(await handsOver(slug)).toBe(true);
  });

  it("counts `app guide` printing the guide as handing it over", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);

    await app(["guide", slug]);
    expect(await handsOver(slug)).toBe(false);
  });

  it("hands it over again once the chat's own rollover cut the call that showed it", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const later = await app(["list"]);

    await rollOver(sessionId, later.messageId);

    expect(await handsOver(slug)).toBe(true);
  });

  it("hands it over again once the guide was edited", async () => {
    const slug = `guide-${chats}`;
    const { slug: id } = await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);

    await writeAppGuide(id, "# Guide\n\nEvery path takes a trailing slash.");

    expect(await handsOver(slug)).toBe(true);
    expect(await handsOver(slug)).toBe(false);
  });

  it("hands it over to a task forked after the chat rolled over, whose model never saw it", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const later = await app(["list"]);
    await rollOver(sessionId, later.messageId);

    // What `task new` writes: the task carries the chat's boundary.
    const task = await addChildTask(chatId, {
      createdAt: new Date(),
      forkedAtMessageId: later.messageId,
      id: StoreId.newSessionId(),
      rolledOverAfterMessageId: later.messageId,
      title: "Forked",
      updatedAt: new Date(),
    });

    expect(await handsOver(slug, { session: task.id })).toBe(true);
    expect(await handsOver(slug, { session: task.id })).toBe(false);
  });

  it("counts a hand-off before the rollover as seen by a model the session lifted the boundary for, as the request does", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);
    expect(await handsOver(slug)).toBe(true);
    const later = await app(["list"]);
    await rollOver(sessionId, later.messageId, 1000, {
      roomy: { lifted: true, usableTokens: 2000 },
      small: { lifted: false, usableTokens: 1000 },
    });

    expect(await handsOver(slug, { model: "roomy" })).toBe(false);
    expect(await handsOver(slug, { model: "small" })).toBe(true);
  });

  it("hands a script every connected API app's unread guide at its first stop, and the shell only the one it asked", async () => {
    const first = `guide-${chats}`;
    const second = `guide-${chats}-b`;
    await connectedApiApp(first);
    await connectedApiApp(second);
    const ask = (surface: "cli" | "script") =>
      dispatch(
        "apps.request",
        { app: first, method: "GET", path: "/me" },
        capabilityContexts(
          {
            chatId,
            role: "task",
            services: createMockServices({
              models: NO_MODELS,
              ...NO_APP,
              apps,
            }),
            sessionId,
          },
          surface,
        )(),
      );

    const script = await ask("script");
    expect("error" in script && script.error.kind).toBe("read-first");
    const message = "error" in script ? script.error.message : "";
    expect(message).toContain(`--- the guide to "${first}" ---`);
    expect(message).toContain(`--- the guide to "${second}" ---`);
    expect(message).toContain(
      "One sent to /dev/null or cut with head does not count",
    );

    const shell = await ask("cli");
    const one = "error" in shell ? shell.error.message : "";
    expect(one).toMatch(
      /^Not sent \(exit 3\): before the first request to "[^"]+", its guide\./,
    );
    expect(one).not.toContain(second);
  });

  /** An app on its site with an API of its own id beside it, both by names no one has. */
  async function withFurtherApi(slug: string) {
    await seedApp(slug, {
      guide: `The garden ${slug}.`,
      name: "Plotwise",
      setup: { type: "web", url: "https://plotwise.example" },
    });
    await connectedApiApp(`${slug}.api`);
  }

  it("hands an app's guide over once however it is reached, and each API's reference by itself", async () => {
    const slug = `guide-${chats}`;
    await withFurtherApi(slug);

    const first = await app(["request", slug, "GET", "/me"]);
    expect(first.exitCode).toBe(3);
    expect(first.stderr).toContain(`The garden ${slug}.`);
    expect(first.stderr).toContain(
      `Its API is at https://api.unknown.invalid/v1: \`instrument app request ${slug} GET /path\``,
    );
    expect(await handsOver(slug)).toBe(false);

    await connectedApiApp(`${slug}.reports`, "https://reports.unknown.invalid");
    const other = await app(["request", `${slug}.reports`, "GET", "/me"]);
    expect(other.exitCode).toBe(3);
    expect(other.stderr).not.toContain(`The garden ${slug}.`);
    expect(other.stderr).toContain(`request ${slug}.reports GET /path`);
  });

  it("prints the guide as it is stored, so it goes back in unchanged, and the rest on stderr", async () => {
    const slug = `guide-${chats}`;
    await withFurtherApi(slug);

    for (const name of [slug, `${slug}.api`]) {
      const read = await app(["guide", name]);
      expect(read.stdout).toBe(`The garden ${slug}.\n`);
      const wrote = await app(["guide", name], {
        stdin: encodeUtf8ToBytes(read.stdout),
      });
      expect(wrote.exitCode).toBe(0);
      expect((await app(["guide", name])).stdout).toBe(read.stdout);
    }
    expect((await app(["guide", slug])).stderr).toBe(
      `What a request to ${slug}.api takes: \`instrument app guide ${slug}.api\`.\n`,
    );
    // Both parts were shown above, so nothing is left to read.
    expect(await handsOver(slug)).toBe(false);
  });

  it("hands a script every further API at its first stop, each app's guide once", async () => {
    const first = `guide-${chats}`;
    await connectedApiApp(first);
    await withFurtherApi(`${first}-b`);
    await connectedApiApp(
      `${first}-b.reports`,
      "https://reports.unknown.invalid",
    );

    const answer = await dispatch(
      "apps.request",
      { app: first, method: "GET", path: "/me" },
      capabilityContexts(
        {
          chatId,
          role: "task",
          services: createMockServices({ models: NO_MODELS, ...NO_APP, apps }),
          sessionId,
        },
        "script",
      )(),
    );

    const message = "error" in answer ? answer.error.message : "";
    expect(message).toContain(`--- the guide to "${first}-b.api" ---`);
    expect(message).toContain(`--- the guide to "${first}-b.reports" ---`);
    expect(message.split(`The garden ${first}-b.`)).toHaveLength(2);
  });

  it("tells a script what the service answered an error with", async () => {
    const slug = `guide-${chats}`;
    const { slug: id } = await connectedApiApp(slug);
    await writeAppGuide(id, "# Guide");
    await app(["guide", slug]);
    await serviceAnswering((response) => {
      response.writeHead(404, {
        "content-type": "application/json",
        "x-request-id": "r-7",
      });
      response.end('{"error":"no such plot"}');
    });

    const answer = await dispatch(
      "apps.request",
      { app: slug, method: "GET", path: "/plots/90" },
      capabilityContexts(
        {
          chatId,
          role: "chat",
          services: createMockServices({ models: NO_MODELS, ...NO_APP, apps }),
          sessionId,
        },
        "script",
      )(),
    );

    expect("error" in answer && answer.error).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("-> 404"),
      response: {
        body: { error: "no such plot" },
        headers: { "x-request-id": "r-7" },
        status: 404,
      },
    });
  });

  it("counts writing the guide as having it", async () => {
    const slug = `guide-${chats}`;
    await connectedApiApp(slug);

    await app(["guide", slug], {
      stdin: encodeUtf8ToBytes(
        "# Guide\n\nGET /me answers who the key belongs to.\n",
      ),
    });

    expect(await handsOver(slug)).toBe(false);
  });
});

describe("appGuidesShown", () => {
  const guide = "# Guide\n\nThe whole guide.";
  const handOff = (printed: string) => ({ app: "a", hash: "h", printed });
  const filler = (lines: number) =>
    Array.from({ length: lines }, (_, i) => `line ${i} ${"x".repeat(60)}`).join(
      "\n",
    );

  it.each([
    ["an output shown whole", `${guide}\n`, true],
    [
      "a guide the cut kept, in the output's head",
      `${guide}\n${filler(3000)}`,
      true,
    ],
    ["an output the guide never reached", filler(10), false],
    [
      "a guide the cut took, in the output's middle",
      `${filler(3000)}\n${guide}\n${filler(3000)}`,
      false,
    ],
  ])("keeps a hand-off in %s: %s", (_, output, kept) => {
    const printed = `${guide}\n`;
    expect(appGuidesShown([handOff(printed)], output)).toHaveLength(
      kept ? 1 : 0,
    );
  });

  it("keeps one too long to show whole even printed alone", () => {
    const printed = `${filler(3000)}\n`;
    expect(
      appGuidesShown([handOff(printed)], `${filler(10)}\n${printed}`),
    ).toHaveLength(1);
  });

  it("keeps one the model wrote, which its own command holds", () => {
    expect(
      appGuidesShown([{ app: "a", hash: "h" }], filler(9000)),
    ).toHaveLength(1);
  });
});
