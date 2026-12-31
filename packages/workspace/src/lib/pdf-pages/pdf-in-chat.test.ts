import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { type ModelMessage } from "ai";
import { beforeAll, describe, expect, it } from "vitest";

import { type AnyAgent } from "../../agents/types";
import { ChatIdSchema } from "../../schemas/chat-id";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { pdfBytes } from "../../test/helpers/pdf-bytes";
import { withTestRecords } from "../../test/helpers/with-test-records";
import { ChatWrites } from "../chat-writes";
import { prepareModelMessages } from "../prepare-model-messages";
import { roomForRead } from "../room-for-read";
import { estimatedTokensOf } from "../tool-result-clearing";
import { PDF_READ_TOKENS, type PdfRead, readPdf } from "./read-pdf";

withTestRecords();

const { signal } = new AbortController();
const SEEING: AIGatewayModel.ModelFeatures[] = [
  "inputImage",
  "inputText",
  "outputText",
  "tools",
];
const TEXT_ONLY: AIGatewayModel.ModelFeatures[] = SEEING.filter(
  (feature) => feature !== "inputImage",
);

const agent: AnyAgent = {
  agentTools: {},
  getMessages: () => Promise.resolve([]),
  getTools: () => Promise.resolve([]),
  name: "instrument",
  onFinish: () => Promise.resolve(),
  onJoin: () => Promise.resolve(),
  onStart: () => Promise.resolve(),
  shouldContinue: () => Promise.resolve(true),
  systemPrompt: () => "You are a helpful agent.",
};

/** A chat that reads PDFs one after another, each reply's size counted. */
async function readingChat(name: string) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
  const sessionId = StoreId.newSessionId();
  const createdAt = new Date();
  (
    await ChatWrites.startSession(chatId, { createdAt, id: sessionId })
  )._unsafeUnwrap();
  const userId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: userId,
        metadata: { createdAt, sessionId },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId: userId,
              sessionId,
            },
            text: "What do these files say?",
            type: "text",
          },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
  let calls = 0;

  const request = async (model: AIGatewayModel.Type) =>
    sizeOf(
      (
        await prepareModelMessages({
          agent,
          chatId,
          model,
          services,
          sessionId,
          signal,
        })
      )._unsafeUnwrap(),
    );

  /** A reply to a request of `inputTokens` whose one call returned `output`. */
  const reply = async (
    model: AIGatewayModel.Type,
    inputTokens: number,
    outputOf: (messageId: StoreId.Message) => Promise<unknown>,
  ) => {
    const messageId = StoreId.newMessageId();
    calls += 1;
    const save = (parts: SessionMessagePart.Type[]) =>
      ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: {
            createdAt: new Date(),
            finishedAt: new Date(),
            finishReason: "tool-calls",
            modelId: model.canonicalId,
            providerId: "openai",
            sessionId,
            usage: {
              inputTokenDetails: {
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                noCacheTokens: inputTokens,
              },
              inputTokens,
              outputTokenDetails: { reasoningTokens: 0, textTokens: 0 },
              outputTokens: 0,
              totalTokens: inputTokens,
            },
          },
          parts,
          role: "assistant",
        },
        chatId,
      );
    // A step's count is on record before its calls run.
    (await save([]))._unsafeUnwrap();
    const output = await outputOf(messageId);
    (
      await save([
        SessionMessagePart.coerce({
          input: { explanation: "", filePath: `./${calls}.pdf` },
          metadata: {
            createdAt: new Date(),
            endedAt: new Date(),
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          output,
          state: "output-available",
          toolCallId: `call_${calls}`,
          type: "tool-read_file",
        }),
      ])
    )._unsafeUnwrap();
  };

  return {
    open: (model: AIGatewayModel.Type, inputTokens: number, pdf: Buffer) =>
      reply(model, inputTokens, async (messageId) => {
        const result = await readPdf({
          asked: undefined,
          endMissing: false,
          pdf,
          room: await roomForRead({
            chatId,
            messageId,
            model,
            partId: StoreId.newPartId(),
            sessionId,
            wanted: PDF_READ_TOKENS,
          }),
          signal,
          textOnly: !model.features.includes("inputImage"),
        });
        if (result.state !== "read") {
          throw new Error(result.state);
        }
        return pdfOutput(result.content, result.read);
      }),
    reply,
    request,
  };
}

const pdfOutput = (content: string, pdf: PdfRead) => ({
  content,
  displayedLines: content.split("\n").length,
  filePath: "./a.pdf",
  hasMoreLines: false,
  modifiedAt: 0,
  offset: 1,
  pdf,
  state: "exists",
  totalLines: content.split("\n").length,
  truncatedByBytes: false,
});

/** What a request sends: its text, and its files' count and encoded size. */
function sizeOf(messages: ModelMessage[]) {
  const texts: string[] = [];
  const files: { bytes: number; mediaType: string }[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      texts.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (typeof value === "object" && value !== null) {
      if (
        "type" in value &&
        value.type === "file" &&
        "mediaType" in value &&
        "data" in value
      ) {
        const { data } = value;
        const held =
          typeof data === "object" && data !== null && "data" in data
            ? data.data
            : data;
        files.push({
          bytes:
            held instanceof Uint8Array
              ? Math.ceil(held.byteLength / 3) * 4
              : String(held).length,
          mediaType: String(value.mediaType),
        });
        return;
      }
      for (const [key, held] of Object.entries(value)) {
        if (key !== "type") {
          walk(held);
        }
      }
    }
  };
  walk(messages);
  const text = texts.join("\n");
  return {
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
    text,
    tokens: Math.ceil(estimatedTokensOf(text.length, files.length)),
  };
}

const PAGE = `${"The orchard's third plot was pruned before the frost. ".repeat(40)}`;
let long: Buffer;
beforeAll(() => {
  long = pdfBytes({
    pages: Array.from({ length: 24 }, (_, index) => `Plot ${index} ${PAGE}`),
  });
});

describe("a chat that opens long PDFs", () => {
  it.each([
    { contextLength: 32_000, name: "a small window", pricing: undefined },
    {
      contextLength: 200_000,
      name: "a price step at 100K",
      pricing: { higherPriceFromPromptTokens: 100_000, input: 1, output: 5 },
    },
    { contextLength: 1_000_000, name: "a large window", pricing: undefined },
  ])(
    "stays inside the window and what a provider takes with $name",
    { timeout: 60_000 },
    async ({ contextLength, name, pricing }) => {
      const model: AIGatewayModel.Type = {
        ...createMockAIGatewayModel({
          canonicalId: name.replaceAll(" ", "-"),
          contextLength,
          features: SEEING,
        }),
        ...(pricing && { pricing }),
      };
      const chat = await readingChat(`pdfs-${contextLength}`);
      const sizes = [await chat.request(model)];
      for (let opened = 0; opened < 6; opened++) {
        await chat.open(model, sizes.at(-1)?.tokens ?? 0, long);
        sizes.push(await chat.request(model));
      }
      for (const { bytes, files, tokens } of sizes) {
        expect(tokens).toBeLessThan(contextLength);
        expect(files.length).toBeLessThanOrEqual(90);
        expect(bytes).toBeLessThanOrEqual(25 * 1024 * 1024);
      }
      // So a limit is never met by showing nothing.
      expect(sizes[1]?.files.length).toBeGreaterThan(0);
    },
  );

  it(
    "says which pages a request leaves out, beside their text",
    { timeout: 60_000 },
    async () => {
      const model = createMockAIGatewayModel({
        contextLength: 1_000_000,
        features: SEEING,
      });
      const chat = await readingChat("pdfs-dropped");
      for (let opened = 0; opened < 5; opened++) {
        await chat.open(model, 0, long);
      }
      const { text } = await chat.request(model);
      const firstPage = text.slice(
        text.indexOf("--- Page 1 "),
        text.indexOf("--- Page 2 "),
      );
      expect(firstPage.replaceAll(PAGE.trim(), "(its text)"))
        .toMatchInlineSnapshot(`
      "--- Page 1 (picture, 1344x896 px) ---
      Plot 0 (its text)
      <system_note>
      This image or PDF was left out of this request to keep it within what a model accepts at once, and is no longer visible to you. Do not describe it from memory; read the file again if you need it.
      </system_note>
      "
    `);
    },
  );
});

describe("a chat with a PDF, on another model", () => {
  it("keeps every page's text where the model sees no pictures, and says they are gone", async () => {
    const chat = await readingChat("pdfs-text-only");
    const seeing = createMockAIGatewayModel({
      canonicalId: "seeing",
      features: SEEING,
    });
    await chat.open(seeing, 0, pdfBytes({ pages: ["Plums", "Pears"] }));
    expect((await chat.request(seeing)).files).toHaveLength(2);
    const { files, text } = await chat.request(
      createMockAIGatewayModel({ canonicalId: "blind", features: TEXT_ONLY }),
    );
    expect(files).toEqual([]);
    expect(text).toContain("Plums");
    expect(text).toContain("Pears");
    expect(text.match(/Image file removed/g)).toHaveLength(2);
  });

  it.each([
    { expected: ["application/pdf"], features: [...SEEING, "inputFile"] },
    { expected: [], features: SEEING },
  ] satisfies {
    expected: string[];
    features: AIGatewayModel.ModelFeatures[];
  }[])(
    "sends a file an earlier build recorded only to a model that takes one ($features.length)",
    async ({ expected, features }) => {
      const chat = await readingChat(`pdfs-recorded-${features.length}`);
      const model = createMockAIGatewayModel({ features });
      await chat.reply(model, 0, () =>
        Promise.resolve({
          base64Data: pdfBytes({ pages: ["Plums"] }).toString("base64"),
          filePath: "./a.pdf",
          mimeType: "application/pdf",
          modifiedAt: 0,
          state: "pdf",
        }),
      );
      const { files, text } = await chat.request(model);
      expect(files.map(({ mediaType }) => mediaType)).toEqual(expected);
      expect(text.includes("Read it again with `read_file`")).toBe(
        expected.length === 0,
      );
    },
  );
});
