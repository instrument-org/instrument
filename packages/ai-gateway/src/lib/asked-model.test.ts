import { expect, it } from "vitest";

import { askedModel } from "./asked-model";

/** A body that arrives in these chunks. */
const chunked = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  });

it.each([
  [['{ "model" : "openai/large", ', '"messages":[', '"hi"]}'], "openai/large"],
  [['{"messages":["\\"model\\":\\"x\\""],', '"model":"large"}'], undefined],
  [["--form\r\nmodel", "\r\nwhisper"], undefined],
  [[], undefined],
])(
  "reads the model out of %j, and gives the body back whole",
  async (chunks, model) => {
    const asked = await askedModel({
      body: chunked(chunks),
      headers: new Headers(),
      path: "/chat/completions",
    });

    expect(asked.model).toBe(model);
    expect(await new Response(asked.body).text()).toBe(chunks.join(""));
  },
);
