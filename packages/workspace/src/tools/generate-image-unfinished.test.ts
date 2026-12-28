import fs from "node:fs/promises";
import path from "node:path";
import { err, ok } from "neverthrow";
import { beforeEach, expect, it, vi } from "vitest";

import { TypedError } from "../lib/errors";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { runTool } from "../test/helpers/run-tool";
import { withTempDir } from "../test/helpers/temp-dir";
import { GenerateImage } from "./generate-image";
import { type WorkspaceServices } from "../lib/workspace-services";

const stream = vi.hoisted(() => ({ fails: true }));

// A stream that shows a partial frame, then ends in an error or the picture.
vi.mock(import("../lib/generate-images"), async (importOriginal) => ({
  ...(await importOriginal()),
  generateImageStream: async function* () {
    const frame = (text: string, kind: "final" | "partial") =>
      ok({
        config: { displayName: "x", id: "x", type: "openrouter" },
        images: [
          {
            base64: Buffer.from(text).toString("base64"),
            mediaType: "image/png",
          },
        ],
        kind,
        modelId: "m",
      });
    yield frame("HALF-DRAWN", "partial");
    if (stream.fails) {
      yield err(new TypedError.APICall("Image stream failed"));
      return;
    }
    yield frame("PICTURE", "final");
  } as never,
}));

const model = createMockAIGatewayModel();
const root = withTempDir("generate-image-unfinished");
let chatId: ChatId;
let chatDir: string;
let services: WorkspaceServices;

beforeEach(async () => {
  chatDir = path.join(root.path, "tasks", "test");
  await fs.mkdir(chatDir, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(chatDir, {
    imageModel: {
      doGenerate: vi.fn(),
      maxImagesPerCall: undefined,
      modelId: "m",
      provider: "p",
      specificationVersion: "v4",
    } as never,
    model,
  }));
});

const make = async (filePath: string) =>
  (
    await runTool(
      GenerateImage,
      {
        chatId,
        input: { explanation: "draw", filePath, prompt: "a poster" },
        model,
        signal: AbortSignal.timeout(30_000),
      },
      services,
    )
  )._unsafeUnwrap();

/** Each picture in the chat's folder, by its name, with what is in it. */
const pictures = async () => {
  const names = (await fs.readdir(root.path, { recursive: true })).filter(
    (name) => name.endsWith(".png"),
  );
  return Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [
        path.basename(name),
        await fs.readFile(path.join(root.path, name), "utf8"),
      ]),
    ),
  );
};

it("leaves the picture that was there when the next one fails partway", async () => {
  stream.fails = false;
  await make("poster");
  stream.fails = true;
  expect(await make("poster")).toMatchObject({ state: "failure" });
  expect(await pictures()).toEqual({ "poster.png": "PICTURE" });
});

it("leaves nothing where a first picture fails partway", async () => {
  stream.fails = true;
  expect(await make("poster")).toMatchObject({ state: "failure" });
  expect(await pictures()).toEqual({});
});

it("keeps names that differ after a dot apart", async () => {
  stream.fails = false;
  await make("logo-v1.1");
  await make("logo-v1.2");
  await make("logo.png");
  expect(Object.keys(await pictures()).toSorted()).toEqual([
    "logo-v1.1.png",
    "logo-v1.2.png",
    "logo.png",
  ]);
});
