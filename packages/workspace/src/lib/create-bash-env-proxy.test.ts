import { Bash } from "just-bash";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { type Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createTsxBashWorker } from "../test/helpers/tsx-bash-worker";
import { createRemoteBash, setBashWorkerFactory } from "./bash-worker/client";
import { createLocalBashEnv } from "./create-bash-env";
import {
  createProxyRoutes,
  DIRECT,
  installProxyDispatcher,
  type ProxyRoute,
} from "./system-proxy";
import { type WorkspaceServices } from "./workspace-services";
import { type ChatId } from "../schemas/chat-id";

// The shell's `curl` runs in the bash worker, which asks main for each
// origin's route. Main's routes here name a local proxy for every origin but
// `direct.test`, as a PAC file might, and the first lookup for `busy.test`
// fails.

// The worker compiles from source under tsx, which takes seconds the first time.
const WORKER_TIMEOUT_MS = 60_000;

const workers: Worker[] = [];
let tmpDir: string;
let chatId: ChatId;
let services: WorkspaceServices;
let proxy: http.Server;
/** The request lines the proxy was sent, `GET http://host/path`. */
const proxied: string[] = [];

beforeAll(async () => {
  proxy = http.createServer((req, res) => {
    proxied.push(`${req.method} ${req.url}`);
    res.end("via proxy");
  });
  await new Promise<void>((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  const route: ProxyRoute = {
    kind: "proxy",
    uri: `http://127.0.0.1:${address.port}`,
  };
  let failures = 1;
  installProxyDispatcher({
    routes: createProxyRoutes({
      lookUp: async (origin) => {
        if (origin === "http://busy.test" && failures-- > 0) {
          throw new Error("no PAC");
        }
        return origin === "http://direct.test" ? DIRECT : route;
      },
    }),
  });

  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bash-proxy-"));
  const chatRoot = path.join(tmpDir, "tasks", "test");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.mkdir(path.join(chatRoot, ".instrument"), { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model: createMockAIGatewayModel(),
    },
  ));
  setBashWorkerFactory((options) => {
    const worker = createTsxBashWorker(options);
    workers.push(worker);
    return worker;
  });
}, WORKER_TIMEOUT_MS);

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.terminate()));
  await new Promise((resolve) => proxy.close(resolve));
  await fs.rm(tmpDir, { force: true, recursive: true });
});

function runInWorker(command: string) {
  const options = { chatId, services, sessionId: StoreId.newSessionId() };
  return createRemoteBash(
    options,
    () => createLocalBashEnv(options),
    async () => ({ capabilities: [] }),
  ).exec(command, { signal: AbortSignal.timeout(WORKER_TIMEOUT_MS) });
}

describe("curl under a system proxy", { timeout: WORKER_TIMEOUT_MS }, () => {
  it("goes through the proxy main names for its origin", async () => {
    const result = await runInWorker("curl -sS http://proxied.test/page");

    expect(result.stdout).toBe("via proxy");
    expect(proxied).toContain("GET http://proxied.test/page");
  });

  it("goes straight to an origin main names DIRECT", async () => {
    const result = await runInWorker("curl -sS http://direct.test/page");

    expect(result.exitCode).not.toBe(0);
    expect(proxied.join("\n")).not.toContain("direct.test");
  });

  it("asks main again after a lookup that failed", async () => {
    const result = await runInWorker(
      "curl -s http://busy.test/a; curl -s http://busy.test/b",
    );

    expect(result.stdout).toBe("via proxy");
    expect(proxied.filter((line) => line.includes("busy.test"))).toEqual([
      "GET http://busy.test/b",
    ]);
  });

  // The sandbox allows private ranges, so guarded-fetch hands the request to
  // the global `fetch` the proxy sits under. Where they are denied, it pins
  // each connection with a dispatcher of its own, so a proxy never opens a
  // private target the check refused.
  it("leaves a private target refused where private ranges are denied", async () => {
    const bash = new Bash({
      network: {
        dangerouslyAllowFullInternetAccess: true,
        denyPrivateRanges: true,
      },
    });
    const result = await bash.exec(
      "curl -sS http://10.1.2.3/inside; curl -sS http://127.0.0.1:9/inside",
    );

    expect(result.stderr).toMatch(/private\/loopback/);
    expect(result.stdout).toBe("");
    expect(proxied.join("\n")).not.toContain("inside");
  });
});
