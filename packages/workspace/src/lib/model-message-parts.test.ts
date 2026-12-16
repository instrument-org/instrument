import type { ModelMessage } from "ai";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { pngHeaderBytes } from "../test/helpers/png-header";
import { filterUnsupportedMedia } from "./filter-unsupported-media";
import { limitModelImages } from "./limit-model-images";
import { mapModelMessageParts } from "./model-message-parts";
import { normalizeModelImages } from "./normalize-model-images";

/** One message per role, holding every text and media slot the union allows. */
const everySlot: ModelMessage[] = [
  { content: "system prompt", role: "system" },
  {
    content: [
      { text: "user text", type: "text" },
      { data: "b2xk", mediaType: "image/png", type: "file" },
      { image: "b2xk", mediaType: "image/png", type: "image" },
    ],
    role: "user",
  },
  {
    content: [
      { text: "assistant text", type: "text" },
      { data: "b2xk", mediaType: "image/png", type: "file" },
      { text: "a thought", type: "reasoning" },
      {
        input: {},
        toolCallId: "call-1",
        toolName: "search",
        type: "tool-call",
      },
      {
        output: { type: "text", value: "provider-executed result" },
        toolCallId: "call-1",
        toolName: "search",
        type: "tool-result",
      },
    ],
    role: "assistant",
  },
  {
    content: [
      {
        output: { type: "text", value: "text output" },
        toolCallId: "call-2",
        toolName: "bash",
        type: "tool-result",
      },
      {
        output: { type: "error-text", value: "error output" },
        toolCallId: "call-3",
        toolName: "bash",
        type: "tool-result",
      },
      {
        output: {
          type: "content",
          value: [
            { text: "caption", type: "text" },
            { data: "b2xk", mediaType: "image/png", type: "file-data" },
            { data: "b2xk", mediaType: "image/png", type: "image-data" },
            { data: "b2xk", mediaType: "application/pdf", type: "file-data" },
            { type: "image-url", url: "https://example.com/chart.png" },
          ],
        },
        toolCallId: "call-4",
        toolName: "read_file",
        type: "tool-result",
      },
      {
        output: { type: "json", value: { ok: true } },
        toolCallId: "call-5",
        toolName: "bash",
        type: "tool-result",
      },
      {
        approvalId: "approval-1",
        approved: false,
        reason: "denial reason",
        type: "tool-approval-response",
      },
    ],
    role: "tool",
  },
];

describe("mapModelMessageParts", () => {
  it("reaches every text and media slot from a single visitor", async () => {
    // The snapshot is the contract: a slot the traversal stops visiting shows up
    // here as untagged text or surviving media, and the three deliberate
    // omissions -- reasoning, a tool call's input, a json output -- are visible
    // as the parts that came through unchanged.
    const result = await mapModelMessageParts(everySlot, {
      media: ({ mediaType }) => ({
        note: `<dropped ${mediaType ?? "media with no declared type"}>`,
        state: "dropped",
      }),
      text: (text) => `[${text}]`,
    });

    expect(result).toMatchInlineSnapshot(`
      [
        {
          "content": "[system prompt]",
          "role": "system",
        },
        {
          "content": [
            {
              "text": "[user text]",
              "type": "text",
            },
            {
              "text": "<dropped image/png>",
              "type": "text",
            },
            {
              "text": "<dropped image/png>",
              "type": "text",
            },
          ],
          "role": "user",
        },
        {
          "content": [
            {
              "text": "[assistant text]",
              "type": "text",
            },
            {
              "text": "<dropped image/png>",
              "type": "text",
            },
            {
              "text": "a thought",
              "type": "reasoning",
            },
            {
              "input": {},
              "toolCallId": "call-1",
              "toolName": "search",
              "type": "tool-call",
            },
            {
              "output": {
                "type": "text",
                "value": "[provider-executed result]",
              },
              "toolCallId": "call-1",
              "toolName": "search",
              "type": "tool-result",
            },
          ],
          "role": "assistant",
        },
        {
          "content": [
            {
              "output": {
                "type": "text",
                "value": "[text output]",
              },
              "toolCallId": "call-2",
              "toolName": "bash",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "error-text",
                "value": "[error output]",
              },
              "toolCallId": "call-3",
              "toolName": "bash",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "content",
                "value": [
                  {
                    "text": "[caption]",
                    "type": "text",
                  },
                  {
                    "text": "<dropped image/png>",
                    "type": "text",
                  },
                  {
                    "text": "<dropped image/png>",
                    "type": "text",
                  },
                  {
                    "text": "<dropped application/pdf>",
                    "type": "text",
                  },
                  {
                    "type": "image-url",
                    "url": "https://example.com/chart.png",
                  },
                ],
              },
              "toolCallId": "call-4",
              "toolName": "read_file",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "json",
                "value": {
                  "ok": true,
                },
              },
              "toolCallId": "call-5",
              "toolName": "bash",
              "type": "tool-result",
            },
            {
              "approvalId": "approval-1",
              "approved": false,
              "reason": "[denial reason]",
              "type": "tool-approval-response",
            },
          ],
          "role": "tool",
        },
      ]
    `);
  });

  it("puts replaced bytes back in the form the slot carries", async () => {
    const messages: ModelMessage[] = [
      {
        content: [
          { data: "b2xk", mediaType: "image/png", type: "file" },
          {
            data: "data:image/png;base64,b2xk",
            mediaType: "image/png",
            type: "file",
          },
          {
            data: new Uint8Array([1, 2, 3]),
            mediaType: "image/png",
            type: "file",
          },
        ],
        role: "user",
      },
      {
        content: [
          {
            output: {
              type: "content",
              value: [
                { data: "b2xk", mediaType: "image/png", type: "file-data" },
              ],
            },
            toolCallId: "call-1",
            toolName: "read_file",
            type: "tool-result",
          },
        ],
        role: "tool",
      },
    ];

    const result = await mapModelMessageParts(messages, {
      media: () => ({
        bytes: Buffer.from("new"),
        mediaType: "image/webp",
        state: "replaced",
      }),
    });

    expect(result).toMatchInlineSnapshot(`
      [
        {
          "content": [
            {
              "data": "bmV3",
              "mediaType": "image/webp",
              "type": "file",
            },
            {
              "data": "data:image/webp;base64,bmV3",
              "mediaType": "image/webp",
              "type": "file",
            },
            {
              "data": Uint8Array [
                110,
                101,
                119,
              ],
              "mediaType": "image/webp",
              "type": "file",
            },
          ],
          "role": "user",
        },
        {
          "content": [
            {
              "output": {
                "type": "content",
                "value": [
                  {
                    "data": "bmV3",
                    "mediaType": "image/webp",
                    "type": "file-data",
                  },
                ],
              },
              "toolCallId": "call-1",
              "toolName": "read_file",
              "type": "tool-result",
            },
          ],
          "role": "tool",
        },
      ]
    `);
  });

  it("shows a visitor an image part that declares no media type", async () => {
    // The one shape that may omit its type. Skipping it here would make the
    // traversal the place a media part opts out of every pass at once, which is
    // the thing it exists to prevent.
    const seen: (string | undefined)[] = [];
    const messages: ModelMessage[] = [
      { content: [{ image: "b2xk", type: "image" }], role: "user" },
    ];

    await mapModelMessageParts(messages, {
      media: ({ mediaType }) => {
        seen.push(mediaType);
        return { state: "unchanged" };
      },
    });

    expect(seen).toEqual([undefined]);
  });

  it("hands a visitor no bytes for media the provider fetches itself", async () => {
    const seen: (Buffer | undefined)[] = [];
    const messages: ModelMessage[] = [
      {
        content: [
          {
            data: new URL("https://example.com/chart.png"),
            mediaType: "image/png",
            type: "file",
          },
        ],
        role: "user",
      },
    ];

    await mapModelMessageParts(messages, {
      media: ({ bytes }) => {
        seen.push(bytes);
        return { state: "unchanged" };
      },
    });

    expect(seen).toEqual([undefined]);
  });

  it("leaves messages alone when no visitor is given", async () => {
    await expect(mapModelMessageParts(everySlot, {})).resolves.toEqual(
      everySlot,
    );
  });
});

describe("decoding media", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Bytes decoded from base64 while `run` runs. */
  async function bytesDecodedWhile(run: () => Promise<unknown>) {
    const from = vi.spyOn(Buffer, "from");
    await run();
    let total = 0;
    for (const [index, call] of from.mock.calls.entries()) {
      const args: unknown[] = call;
      const result = from.mock.results[index];
      if (args[1] === "base64" && result?.type === "return") {
        total += result.value.byteLength;
      }
    }
    return total;
  }

  /** A tool result carrying one screenshot, as `agent-browser` returns it. */
  function screenshotResult(index: number, bytes: Buffer): ModelMessage {
    return {
      content: [
        {
          output: {
            type: "content",
            value: [
              { text: `shot ${index}`, type: "text" },
              {
                data: { data: bytes.toString("base64"), type: "data" },
                mediaType: "image/png",
                type: "file",
              },
            ],
          },
          toolCallId: `call-${index}`,
          toolName: "bash",
          type: "tool-result",
        },
      ],
      role: "tool",
    };
  }

  // Every request walks the whole window, screenshots and all, through each
  // of these passes, so each decode is megabytes per image per step.
  it("decodes each image once across a request's passes", async () => {
    const screenshot = pngHeaderBytes({ height: 600, width: 800 });
    const messages = [0, 1].map((index) => screenshotResult(index, screenshot));
    const model = createMockAIGatewayModel({
      features: ["inputImage", "inputText", "outputText", "tools"],
    });

    const decoded = await bytesDecodedWhile(async () => {
      const filtered = await filterUnsupportedMedia({ messages, model });
      const normalized = await normalizeModelImages({ messages: filtered });
      await limitModelImages(normalized);
    });

    expect(decoded).toBe(2 * screenshot.byteLength);
  });

  it("knows the length of bytes a pass put in without decoding them", async () => {
    const replaced = await mapModelMessageParts(
      [screenshotResult(0, Buffer.from("old"))],
      {
        media: () => ({
          bytes: Buffer.alloc(10),
          mediaType: "image/png",
          state: "replaced",
        }),
      },
    );
    const lengths: (number | undefined)[] = [];

    const decoded = await bytesDecodedWhile(() =>
      mapModelMessageParts(replaced, {
        media: ({ byteLength }) => {
          lengths.push(byteLength);
          return { state: "unchanged" };
        },
      }),
    );

    expect(lengths).toEqual([10]);
    expect(decoded).toBe(0);
  });
});
