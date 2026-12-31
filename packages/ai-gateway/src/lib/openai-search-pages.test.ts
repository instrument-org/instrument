import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { expect, it } from "vitest";

import { searchPagesIn } from "./openai-search-pages";

/** What the pages of a search read as, its events sent through the AI SDK. */
async function pagesOf(item: Record<string, unknown>) {
  const events = [
    {
      response: { created_at: 1, id: "resp_1", model: "gpt-6-luna" },
      type: "response.created",
    },
    {
      item: {
        action: { query: "museum hours", type: "search" },
        id: "ws_1",
        status: "completed",
        type: "web_search_call",
        ...item,
      },
      output_index: 0,
      type: "response.output_item.done",
    },
    {
      response: { usage: { input_tokens: 1, output_tokens: 1 } },
      type: "response.completed",
    },
  ];
  const openai = createOpenAI({
    apiKey: "test-key",
    fetch: () =>
      Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
  });
  const { stream } = streamText({
    include: { rawChunks: true },
    model: openai("gpt-6-luna"),
    prompt: "museum hours",
    tools: { web_search: openai.tools.webSearch() },
  });
  const found = [];
  for await (const part of stream) {
    const pages =
      part.type === "raw" ? searchPagesIn(part.rawValue) : undefined;
    if (pages) {
      found.push(pages);
    }
  }
  return found;
}

it("reads each page's text without ChatGPT's citation marker and word limit, its dates on their own line", async () => {
  const found = await pagesOf({
    results: [
      {
        snippet:
          "\u{E200}cite\u{E202}turn1search0\u{E201} [wordlim: 200] Published: 4 months ago; Crawled: today; # Hours\nOpen daily from 9am to 5pm.",
        title: "Opening hours",
        type: "text_result",
        url: "https://museum.test/hours",
      },
      { type: "image_result" },
    ],
  });

  expect(found).toMatchInlineSnapshot(`
    [
      [
        {
          "text": "Published: 4 months ago; Crawled: today

    # Hours
    Open daily from 9am to 5pm.",
          "title": "Opening hours",
          "url": "https://museum.test/hours",
        },
      ],
    ]
  `);
});

it("tells a search that found nothing from one that did not say", async () => {
  expect(await pagesOf({ results: [] })).toEqual([[]]);
  expect(await pagesOf({})).toEqual([]);
});
