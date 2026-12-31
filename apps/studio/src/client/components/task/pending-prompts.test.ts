import { type SessionMessage, StoreId } from "@instrument-org/workspace/client";
import { chatSeparators } from "@/client/lib/chat-separators";
import { describe, expect, it } from "vitest";

import {
  pendingPrompt,
  settledPrompts,
  withSentSwitch,
} from "./pending-prompts";

const sessionId = StoreId.newSessionId();

function send(messages: SessionMessage.WithParts[], prompt: string) {
  const entry = pendingPrompt({ messages, prompt, sessionId });
  if (!entry) {
    throw new Error("expected a pending prompt");
  }
  return entry;
}

function stored(
  text: string,
  role: "assistant" | "user" = "user",
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  const parts: SessionMessage.UserWithParts["parts"] = [
    {
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId: id,
        sessionId,
      },
      text,
      type: "text",
    },
  ];
  return role === "user"
    ? { id, metadata: { createdAt, sessionId }, parts, role }
    : {
        id,
        metadata: {
          createdAt,
          finishReason: "stop",
          modelId: "m",
          providerId: "p",
          sessionId,
        },
        parts,
        role,
      };
}

describe("pendingPrompt", () => {
  it("has the box's files and folders, each file as the box shows it", () => {
    const entry = pendingPrompt({
      items: [
        {
          id: "1",
          mimeType: "image/png",
          name: "boxes.png",
          path: "/w/boxes.png",
          size: 12,
          type: "file",
          url: "blob:boxes",
        },
        { id: "2", path: "/w/orders", type: "folder" },
        {
          id: "3",
          mimeType: "image/png",
          name: "Pasted.png",
          size: 3,
          source: { file: new Blob() },
          type: "file",
          url: "blob:pasted",
        },
      ],
      messages: [],
      prompt: "Are these right?",
      sessionId,
    });
    expect(entry?.message.parts[1]).toMatchObject({
      data: {
        files: [
          { filePath: "/w/boxes.png", filename: "boxes.png" },
          { filePath: "attachments/3", filename: "Pasted.png" },
        ],
        folders: [{ path: "/w/orders" }],
      },
      type: "data-attachments",
    });
    expect([...(entry?.files ?? [])]).toEqual([
      ["/w/boxes.png", { hostPath: "/w/boxes.png", url: "blob:boxes" }],
      ["attachments/3", { url: "blob:pasted" }],
    ]);
  });

  it("draws the words as they will be stored", () => {
    expect(send([], "  hello there \n").message.parts[0]).toMatchObject({
      text: "hello there",
      type: "text",
    });
  });

  it("says from the press that the chat moved to this computer", () => {
    const before = {
      ...stored("One"),
      writtenOn: { device: "laptop", here: false, name: "Laptop" },
    };
    const first = send([before], "Two").message;
    expect(chatSeparators([before, first]).get(first.id)).toMatchObject({
      computer: { back: false, to: { here: true } },
      timed: true,
    });

    // One more, sent before the first is stored, is on the same computer.
    const second = send([before], "Three").message;
    const storedFirst = {
      ...first,
      writtenOn: { device: "desktop", here: true, name: "Desktop" },
    };
    expect(chatSeparators([before, storedFirst, second]).has(second.id)).toBe(
      false,
    );
  });

  it("draws nothing for a send with no words", () => {
    expect(pendingPrompt({ messages: [], prompt: "  ", sessionId })).toBe(
      undefined,
    );
  });
});

describe("settledPrompts", () => {
  it("finds a prompt's stored copy once it arrives", () => {
    const before = [stored("earlier")];
    const entry = send(before, "hi");
    const copy = stored("hi");
    expect(settledPrompts([entry], before).size).toBe(0);
    expect([...settledPrompts([entry], [...before, copy])]).toEqual([
      [copy.id, entry],
    ]);
  });

  it("is not settled by the same words said before it was sent, or by the reply", () => {
    const before = [stored("ok")];
    const entry = send(before, "ok");
    expect(
      settledPrompts([entry], [...before, stored("ok", "assistant")]).size,
    ).toBe(0);
  });

  it("waits for one stored copy per send of the same words", () => {
    const first = send([], "again");
    const second = send([], "again");
    const one = stored("again");
    const two = stored("again");
    expect([...settledPrompts([first, second], [one])]).toEqual([
      [one.id, first],
    ]);
    expect([...settledPrompts([first, second], [one, two])]).toEqual([
      [one.id, first],
      [two.id, second],
    ]);
  });
});

describe("withSentSwitch", () => {
  const change = { from: { modelId: "a" }, to: { modelId: "b" } };
  const entry = pendingPrompt({
    change,
    messages: [],
    prompt: "go",
    sessionId,
  });
  const switches = (messages: readonly { parts: { type: string }[] }[]) =>
    messages.map(
      ({ parts }) =>
        parts.filter((part) => part.type === "data-modelChange").length,
    );

  it("keeps the line on the stored copy until the turn records its own", () => {
    const copy = stored("go");
    expect(switches(withSentSwitch([copy], entry))).toEqual([1]);
    const recorded = {
      ...copy,
      parts: [...copy.parts, ...(entry?.message.parts.slice(1) ?? [])],
    } as typeof copy;
    expect(switches(withSentSwitch([recorded], entry))).toEqual([1]);
  });

  it.each([
    ["a reply follows", [stored("go"), stored("done", "assistant")]],
    ["it is another message", [stored("else")]],
  ])("adds nothing once %s", (_, messages) => {
    expect(withSentSwitch(messages, entry)).toBe(messages);
  });

  it("adds nothing for a send with no switch", () => {
    const messages = [stored("go")];
    expect(withSentSwitch(messages, send([], "go"))).toBe(messages);
  });
});
