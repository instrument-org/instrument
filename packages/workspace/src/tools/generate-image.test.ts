import { type ImageModelV4 } from "@ai-sdk/provider";
import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { measureImage } from "../lib/render-image";
import { grantFolder } from "../lib/chat/grants";
import { shellPath } from "../lib/workspace-fs-layout";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { runTool } from "../test/helpers/run-tool";
import { withTempDir } from "../test/helpers/temp-dir";
import { capabilityContexts } from "../lib/capabilities/context";
import { StoreId } from "../schemas/store-id";
import { GenerateImage, generateImageCapability } from "./generate-image";
import { type WorkspaceServices } from "../lib/workspace-services";

// 1x1 transparent PNG
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A HEIC still, the format an iPhone hands over. */
const HEIC_FIXTURE = path.resolve(
  import.meta.dirname,
  "../../fixtures/assets/photo.heic",
);

const doGenerate = vi.fn().mockResolvedValue({
  images: [PNG_BASE64],
  rawResponse: { headers: {} },
  usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
  warnings: [],
});

const mockImageModel: ImageModelV4 = {
  doGenerate,
  maxImagesPerCall: undefined,
  modelId: "mock-image-model",
  provider: "mock-provider",
  specificationVersion: "v4",
};

const model = createMockAIGatewayModel();
const root = withTempDir("generate-image");

let chatId: ChatId;
let services: WorkspaceServices;
let photosDir: string;

beforeEach(async () => {
  photosDir = path.join(root.path, "Photos");
  const chatDir = path.join(root.path, "tasks", "test");
  await fs.mkdir(photosDir, { recursive: true });
  await fs.mkdir(chatDir, { recursive: true });

  ({ chatId, services } = createMockChatConfigForDir(chatDir, {
    imageModel: mockImageModel,
    model,
  }));
  await grantFolder({ chatId, path: photosDir, source: "attached" });
});

/** A file in the granted folder, at the path the agent reaches it by. */
function photo(name: string) {
  return shellPath(path.join(photosDir, name));
}

function makeExecuteArgs(
  input: Parameters<typeof GenerateImage.execute>[0]["input"],
) {
  return {
    input,
    model,
    signal: AbortSignal.timeout(30_000),
    chatId,
  };
}

/**
 * What the reference images handed to the provider actually are, read from
 * their bytes.
 *
 * Not the media type the request declares: the AI SDK labels a buffer it cannot
 * identify `image/png` regardless, so a HEIC that reached the provider
 * unconverted would announce itself as a PNG and an assertion on that would
 * pass while the bug shipped.
 */
function sentSourceImageFormats() {
  // `vi.fn()` records its arguments untyped; this names what the call holds.
  const options = doGenerate.mock.calls[0]?.[0] as
    | Parameters<ImageModelV4["doGenerate"]>[0]
    | undefined;
  return options?.files?.map((file) =>
    file.type === "file" ? measureImage(Buffer.from(file.data))?.format : "url",
  );
}

describe("GenerateImage source images", () => {
  it("accepts a source image from a granted folder and echoes its path", async () => {
    await fs.writeFile(
      path.join(photosDir, "cat.png"),
      Buffer.from(PNG_BASE64, "base64"),
    );

    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "remix",
        filePath: "output/remix",
        prompt: "A stylized version of the cat",
        sourceImages: [photo("cat.png")],
      }),
      services,
    );

    const output = result._unsafeUnwrap();
    expect(output.state).toBe("success");
    if (output.state === "success") {
      expect(output.sourceImages).toEqual([
        { filePath: photo("cat.png"), modifiedAt: expect.any(Number) },
      ]);
      expect(output.images[0]?.filePath).toBe("output/remix.png");
    }
  });

  // The whole point of the conversion pass: what leaves here is a format the
  // provider accepts, whatever the user happened to attach. A HEIC reaching it
  // comes back as a 400 that names the image by position and nothing else.
  // Our image model is an alias the same way the text one is, so without the
  // served id an image records the alias and nothing about what drew it.
  it("records the model that drew the image when it is a different one", async () => {
    doGenerate.mockResolvedValueOnce({
      images: [PNG_BASE64],
      rawResponse: { headers: {} },
      response: {
        modelId: "openai/gpt-image-2",
        timestamp: new Date("2026-08-30T00:00:00.000Z"),
      },
      usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
      warnings: [],
    });

    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "draw",
        filePath: "output/drawn",
        prompt: "A cat",
      }),
      services,
    );

    const output = result._unsafeUnwrap();
    expect(output.state).toBe("success");
    if (output.state === "success") {
      expect(output.modelIdServed).toBe("openai/gpt-image-2");
    }
  });

  it("leaves the served model absent when the provider names the one we asked for", async () => {
    doGenerate.mockResolvedValueOnce({
      images: [PNG_BASE64],
      rawResponse: { headers: {} },
      response: {
        modelId: "mock-image-model",
        timestamp: new Date("2026-08-30T00:00:00.000Z"),
      },
      usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
      warnings: [],
    });

    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "draw",
        filePath: "output/drawn",
        prompt: "A cat",
      }),
      services,
    );

    const output = result._unsafeUnwrap();
    expect(output.state).toBe("success");
    if (output.state === "success") {
      expect(output.modelIdServed).toBeUndefined();
    }
  });

  it("converts a phone photo before the provider ever sees it", async () => {
    await fs.copyFile(HEIC_FIXTURE, path.join(photosDir, "IMG_4021.heic"));

    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "remix",
        filePath: "output/remix",
        prompt: "A stylized version of the photo",
        sourceImages: [photo("IMG_4021.heic")],
      }),
      services,
    );

    expect(result._unsafeUnwrap().state).toBe("success");
    expect(sentSourceImageFormats()).toEqual(["png"]);
  }, 30_000);

  it("errors cleanly when a source image in a folder does not exist", async () => {
    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "remix",
        filePath: "output/remix",
        prompt: "x",
        sourceImages: [photo("missing.png")],
      }),
      services,
    );

    expect(result._unsafeUnwrapErr().message).toBe(
      `Source image not found: ${photo("missing.png")}`,
    );
  });

  it("refuses a source image the model could not decode, naming the file", async () => {
    await fs.writeFile(path.join(photosDir, "cat.png"), "<!doctype html>");

    const result = await runTool(
      GenerateImage,
      makeExecuteArgs({
        explanation: "remix",
        filePath: "output/remix",
        prompt: "x",
        sourceImages: [photo("cat.png")],
      }),
      services,
    );

    expect(result._unsafeUnwrapErr().message).toBe(
      `Source image ${photo("cat.png")} is not readable as an image. It may be truncated, or it may not be the format its name claims.`,
    );
  });

  // A finished image goes straight where it belongs, such as the chat's own
  // folder, and is named back by its full path, as the file tools name it.
  it("generates into a folder it may write to", async () => {
    const result = await runTool(
      GenerateImage,
      {
        ...makeExecuteArgs({
          explanation: "write into the folder",
          filePath: photo("cats/generated"),
          prompt: "A cat",
        }),
      },
      services,
    );

    const output = result._unsafeUnwrap();
    expect(output.state === "success" && output.images[0]?.filePath).toBe(
      photo("cats/generated.png"),
    );
    await expect(fs.readdir(path.join(photosDir, "cats"))).resolves.toEqual([
      "generated.png",
    ]);
  });
});

describe("GenerateImage at a path that has an image", () => {
  it("saves to the path asked for, replacing an image there", async () => {
    const results = [];
    for (const prompt of ["A poster", "A bigger poster"]) {
      results.push(
        await runTool(
          GenerateImage,
          makeExecuteArgs({
            explanation: "a poster",
            filePath: photo("posters/poster"),
            prompt,
          }),
          services,
        ),
      );
    }

    const paths = results.map((result) => {
      const output = result._unsafeUnwrap();
      return output.state === "success" ? output.images[0]?.filePath : "";
    });
    expect(paths).toEqual([
      photo("posters/poster.png"),
      photo("posters/poster.png"),
    ]);
  });
});

describe("GenerateImage into a folder it may not write", () => {
  it("refuses before the model is asked", async () => {
    doGenerate.mockClear();
    const elsewhere = path.join(root.path, "Elsewhere");
    await fs.mkdir(elsewhere, { recursive: true });

    const result = await runTool(
      GenerateImage,
      {
        ...makeExecuteArgs({
          explanation: "write outside",
          filePath: shellPath(path.join(elsewhere, "generated")),
          prompt: "A cat",
        }),
      },
      services,
    );

    expect(result.isErr()).toBe(true);
    expect(doGenerate).not.toHaveBeenCalled();
    await expect(fs.readdir(elsewhere)).resolves.toEqual([]);
  });
});

describe("GenerateImage with nothing that makes images", () => {
  it("tells the agent what the person sees and to leave the image", async () => {
    const claude = createMockAIGatewayModel({ provider: "claude-account" });
    const chatDir = path.join(root.path, "tasks", "claude");
    await fs.mkdir(chatDir, { recursive: true });
    const { chatId: claudeChat, services: claudeServices } =
      createMockChatConfigForDir(chatDir, {
        model: claude,
      });
    const input = {
      explanation: "make the header",
      filePath: "header",
      prompt: "A help desk team, flat illustration",
    };

    const result = await runTool(
      GenerateImage,
      {
        chatId: claudeChat,
        input,
        model: claude,
        signal: AbortSignal.timeout(30_000),
      },
      claudeServices,
    );

    const output = result._unsafeUnwrap();
    expect(output).toMatchObject({
      errorType: "no-image-model",
      state: "failure",
    });
    expect(GenerateImage.toModelOutput({ input, output, toolCallId: "call_1" }))
      .toMatchInlineSnapshot(`
        {
          "type": "error-text",
          "value": "Nothing connected here makes images. A card under your reply offers the person a free Instrument account, which makes images in any chat, and stays there until they sign in. Say so in one plain sentence and leave the image for now: when they sign in from the card, you are woken to make it. They can also add a provider that makes images at [Image model](instrument://settings/image-model).",
        }
      `);
  });
});

describe("GenerateImage when the image model fails", () => {
  it("names the model and its connection and links the setting", async () => {
    doGenerate.mockRejectedValueOnce(new Error("quota"));
    const input = {
      explanation: "make the header",
      filePath: "header",
      prompt: "A help desk team, flat illustration",
    };

    const output = (
      await runTool(GenerateImage, makeExecuteArgs(input), services)
    )._unsafeUnwrap();

    expect(output).toMatchObject({
      errorType: "api-call",
      imageModel: { connection: "Instrument", name: "Auto" },
      state: "failure",
    });
    expect(GenerateImage.toModelOutput({ input, output, toolCallId: "call_1" }))
      .toMatchInlineSnapshot(`
      {
        "type": "error-text",
        "value": "Failed to generate image with Auto on Instrument: quota
      The image model is Auto on Instrument. The user picks the image model at [Image model](instrument://settings/image-model). When another model might make it, say so and link that setting.",
      }
    `);
  });
});

describe("instrument.images.generate", () => {
  it("names the model that drew the image, where an alias named another", async () => {
    doGenerate.mockResolvedValueOnce({
      images: [PNG_BASE64],
      rawResponse: { headers: {} },
      response: {
        modelId: "openai/gpt-image-2",
        timestamp: new Date("2026-08-30T00:00:00.000Z"),
      },
      usage: { inputTokens: 10, outputTokens: 0, totalTokens: 10 },
      warnings: [],
    });
    const script = {
      ...capabilityContexts(
        { chatId, role: "chat", services, sessionId: StoreId.newSessionId() },
        "script",
      )(),
      callingModel: () => Promise.resolve(model),
    };

    const output = await generateImageCapability.run(
      { filePath: "output/drawn", prompt: "A cat" },
      script,
    );

    expect(output.model).toBe("openai/gpt-image-2");
  });
});
