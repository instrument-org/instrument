import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import {
  finalReplyText,
  latestTurnText,
  notificationText,
} from "./notification-text";

describe("notificationText", () => {
  it.each([
    [
      "a message fence by its body",
      "Here it is.\n\n```message\n---\nmessage: chat\nto: Team\nvia: Slack\n---\nI also **worked** on it.\n```",
      "Here it is. I also worked on it.",
    ],
    [
      "past a files fence",
      "Done.\n\n```files\n/Users/mac-user/report.html\n```",
      "Done.",
    ],
  ])("reads %s", (_label, reply, expected) => {
    expect(notificationText(reply)).toBe(expected);
  });
});

describe("finalReplyText", () => {
  it.each([
    [
      "the answer, past the preamble before the work",
      [
        "I'll compare the newest raw and clean transcripts.",
        "Yes, that was a transcription error.",
      ],
      "Yes, that was a transcription error.",
    ],
    [
      "the last words when the last step only shows files",
      ["Here's the report.", "```files\n/Users/mac-user/report.html\n```"],
      "Here's the report.",
    ],
    ["nothing when the turn only acted", [], undefined],
  ])("reads %s", (_label, texts, expected) => {
    expect(finalReplyText(texts)).toBe(expected);
  });
});

/** A message of `role` with one text part per text, of a session of its own. */
function said(
  role: "assistant" | "user",
  ...texts: string[]
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = {
    createdAt: new Date(0),
    sessionId: StoreId.newSessionId(),
  };
  // A test double: only the role and the text parts are read.
  return {
    id,
    metadata,
    parts: texts.map((text) => ({
      metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
      text,
      type: "text",
    })),
    role,
  } as SessionMessage.WithParts;
}

describe("latestTurnText", () => {
  it.each([
    [
      "the last words since the person last spoke",
      [
        said("user", "Is the report done?"),
        said("assistant", "Not yet."),
        said("user", "And now?"),
        said("assistant", "Checking."),
        said("assistant", "Yes, it is done."),
      ],
      "Yes, it is done.",
    ],
    [
      "nothing when the turn only acted",
      [said("user", "Tidy up."), said("assistant")],
      undefined,
    ],
  ])("reads %s", (_label, messages, expected) => {
    expect(latestTurnText(messages)).toBe(expected);
  });
});
