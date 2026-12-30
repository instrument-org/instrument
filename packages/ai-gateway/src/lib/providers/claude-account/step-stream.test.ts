import { STREAM_ENDED_EARLY_CODE } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { replayStep } from "./step-fixtures";

const event = (body: object) => ({
  event: body,
  parent_tool_use_id: null,
  type: "stream_event",
});

const start = (id: string) =>
  event({
    message: { id, model: "claude-haiku-5-5", usage: {} },
    type: "message_start",
  });

const text = (words: string) => [
  event({
    content_block: { text: "", type: "text" },
    index: 0,
    type: "content_block_start",
  }),
  event({
    delta: { text: words, type: "text_delta" },
    index: 0,
    type: "content_block_delta",
  }),
  event({ index: 0, type: "content_block_stop" }),
];

const end = [
  event({
    delta: { stop_reason: "end_turn" },
    type: "message_delta",
    usage: {},
  }),
  event({ type: "message_stop" }),
];

const result = (extra: object = {}) => ({
  is_error: false,
  modelUsage: {},
  result: "",
  subtype: "success",
  type: "result",
  ...extra,
});

const step = (messages: unknown[]) =>
  replayStep({ builtInTools: [], messages, tools: ["bash"] });

describe("pumpStep", () => {
  // The order Claude Code 2.1.358 sent when its connection was dropped
  // partway through a reply.
  it("fails a reply whose connection dropped, before Claude Code's own retry of it", async () => {
    await expect(
      step([
        start("msg_1"),
        ...text("Half of the ans"),
        event({ type: "message_stop" }),
        { subtype: "api_retry", type: "system" },
        start("msg_2"),
        ...text("Half of the answer, and the rest."),
        ...end,
        result(),
      ]),
    ).rejects.toMatchObject({
      responseBody: expect.stringContaining(STREAM_ENDED_EARLY_CODE) as string,
      // With one of the API's, the workspace would not try again.
      statusCode: undefined,
    });
  });

  it("branches from the message sent, past Claude Code's record of a model switch", async () => {
    const { forkPoint } = await step([
      { message: { content: [] }, type: "user", uuid: "sent" },
      {
        isReplay: true,
        message: { content: "Set model" },
        type: "user",
        uuid: "switch",
      },
      start("msg_1"),
      ...text("Hello"),
      ...end,
      result(),
    ]);
    expect(forkPoint).toBe("sent");
  });

  it("reads Fast as off once it was turned down, though the result says on", async () => {
    const { fastMode } = await step([
      {
        key: "fast-mode-overage-rejected",
        subtype: "notification",
        type: "system",
      },
      start("msg_1"),
      ...text("Hello"),
      ...end,
      result({ fast_mode_state: "on" }),
    ]);
    expect(fastMode?.state).toBe("off");
  });
});
