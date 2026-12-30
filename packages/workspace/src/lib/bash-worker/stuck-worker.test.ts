import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { createLocalBashEnv } from "../create-bash-env";
import { createRemoteBash, setBashWorkerFactory } from "./client";
import { type FromWorker, type ToWorker } from "./protocol";
import { type WorkspaceServices } from "../workspace-services";

let root: string;
let chatId: ChatId;
let services: WorkspaceServices;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "stuck-worker-"));
  ({ chatId, services } = createMockChatConfigForDir(
    path.join(root, `01k${"stuck".padEnd(23, "0")}`),
  ));
});

afterAll(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Workers that never finish a command, and answer checks only while `isAnswering`. */
function startFakeWorkers(isAnswering: () => boolean) {
  const started: { sent: ToWorker["type"][]; terminate: () => void }[] = [];
  setBashWorkerFactory(() => {
    const events = new EventEmitter();
    const sent: ToWorker["type"][] = [];
    const terminate = vi.fn();
    started.push({ sent, terminate });
    return {
      on: (event: string, listener: (value: never) => void) =>
        // `as`, since an emitter's listeners take whatever was emitted.
        events.on(event, listener as (value: unknown) => void),
      postMessage: (message) => {
        sent.push(message.type);
        if (message.type === "ping" && isAnswering()) {
          events.emit("message", { type: "pong" } satisfies FromWorker);
        }
      },
      ref: () => undefined,
      terminate,
      unref: () => undefined,
    };
  });
  return started;
}

it("replaces a worker that stops answering, and leaves a busy one running", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let isAnswering = true;
  const workers = startFakeWorkers(() => isAnswering);
  const options = { chatId, services, sessionId: StoreId.newSessionId() };
  const bash = createRemoteBash(options, () => createLocalBashEnv(options));

  const settled = vi.fn();
  const run = bash.exec("sleep 9999").catch((error: unknown) => {
    settled(error);
  });
  await vi.waitFor(() => {
    expect(workers[0]?.sent).toContain("exec");
  });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(settled).not.toHaveBeenCalled();

  isAnswering = false;
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  await run;
  expect(String(settled.mock.calls[0]?.[0])).toMatch(/stopped answering/);
  expect(workers[0]?.terminate).toHaveBeenCalledOnce();

  void bash.exec("echo ok").catch(() => undefined);
  await vi.waitFor(() => {
    expect(workers[1]?.sent).toContain("exec");
  });
});
