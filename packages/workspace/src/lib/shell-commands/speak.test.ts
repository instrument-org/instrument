import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { runTool } from "../../test/helpers/run-tool";
import { BashTool } from "../../tools/bash";
import { type SpeechRequest } from "../speech/engine";

/** What the stand-in for the voice model was asked to say, a second each, and the words it fails at. */
const voice = vi.hoisted(() => ({
  asked: [] as SpeechRequest[],
  failsAt: undefined as string | undefined,
}));

vi.mock(import("../speech/engine"), async (importOriginal) => ({
  ...(await importOriginal()),
  createSpeechEngine: () => ({
    close: () => undefined,
    speak: async function* (request: SpeechRequest) {
      voice.asked.push(request);
      await Promise.resolve();
      if (request.text === voice.failsAt) {
        throw new Error("the voice stopped");
      }
      yield new Int16Array(24_000).fill(1000);
    },
  }),
}));

const model = createMockAIGatewayModel();

describe("speak", () => {
  let chatRoot: string;
  let chatId: ChatId;

  beforeEach(async () => {
    voice.asked = [];
    voice.failsAt = undefined;
    const tasksDir = await fs.mkdtemp(path.join(os.tmpdir(), "speak-"));
    chatRoot = path.join(tasksDir, `01k${"speak".padEnd(23, "0")}`);
    await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
    chatId = createMockChatConfigForDir(chatRoot).chatId;
  });

  afterEach(async () => {
    await removeChatsDir(path.dirname(chatRoot));
  });

  async function bash(command: string) {
    const result = await runTool(BashTool, {
      chatId,
      input: { command, yieldMs: 30_000 },
      model,
      sessionId: StoreId.newSessionId(),
      signal: new AbortController().signal,
    });
    return result._unsafeUnwrap();
  }

  it("reads a script in each line's voice into one file", async () => {
    await fs.writeFile(
      path.join(chatRoot, "work", "script.txt"),
      "Host: Welcome.\nGuest (pace 0.2, seed 4): Hello!\n[pause 1.5]\nIt rained.\n",
    );

    const { exitCode, output } = await bash(
      "speak --script work/script.txt --as Host=harper --as Guest=miles --seed 2 --out work/show.wav",
    );

    expect(exitCode).toBe(0);
    expect(output).toContain("✓ work/show.wav  0:06, Harper, Miles");
    expect(
      voice.asked.map(({ pace, seed, text, voice: said }) => [
        said,
        text,
        pace,
        seed,
      ]),
    ).toEqual([
      ["harper", "Welcome.", 0, 2],
      ["miles", "Hello!", 0.2, 4],
      ["miles", "It rained.", 0, 2],
    ]);
    // Three seconds of speech, a pause after each paragraph, and the one asked for.
    const { size } = await fs.stat(path.join(chatRoot, "work", "show.wav"));
    expect((size - 44) / 2 / 24_000).toBeCloseTo(3 + 3 * 0.45 + 1.5, 1);
  });

  it("leaves the file that was there when the speech fails", async () => {
    const file = path.join(chatRoot, "work", "note.mp3");
    await fs.writeFile(file, "earlier");
    voice.failsAt = "Second.";

    const { exitCode, output } = await bash(
      "printf 'First.\\n\\nSecond.\\n' | speak --out work/note.mp3",
    );

    expect(exitCode).toBe(1);
    expect(output).toContain("speak: the voice stopped");
    expect(await fs.readFile(file, "utf8")).toBe("earlier");
    expect(await fs.readdir(path.join(chatRoot, "work"))).toEqual(["note.mp3"]);
  });
});
