import { describe, expect, it } from "vitest";

import { messageSetsIn } from "./message-sets";

const card = (header: string, body: string) =>
  `\`\`\`message\n---\n${header}\n---\n${body}\n\`\`\``;

const shape = (text: string) =>
  messageSetsIn(text).map(({ isOneEach, messages, title, together }) => ({
    fences: messages.map(({ fence, isArriving }) =>
      isArriving ? `${String(fence)} arriving` : fence,
    ),
    isOneEach,
    title,
    together,
  }));

const FIRST = card(
  "message: post\nvia: X\ntitle: X thread\ntogether:\n  - Compose draft",
  "One",
);
const POST = card("message: post\nvia: X", "Two");

describe("messageSetsIn", () => {
  it("joins the messages straight after the one that says together", () => {
    expect(
      shape(
        `Before.\n\n${POST}\n\nThe thread:\n\n${FIRST}\n\n${POST}\n${POST}\n\nAnd one more:\n\n${POST}`,
      ),
    ).toEqual([
      {
        fences: [1, 2, 3],
        isOneEach: false,
        title: "X thread",
        together: ["Compose draft"],
      },
    ]);
  });

  it("leaves messages alone where none says together", () => {
    expect(shape(`${POST}\n\n${POST}`)).toEqual([]);
  });

  it("knows one each from a thread in one channel", () => {
    const email = (to: string, more = "") =>
      card(`message: email\nto: ${to}${more}`, "Hi");
    expect(
      shape(`${email("Ann", "\ntogether: [Compose all]")}\n${email("Ben")}`)[0]
        ?.isOneEach,
    ).toBe(true);
    // Known from the first, before the second has said who it is for.
    expect(shape(email("Ann", "\ntogether: [Compose all]"))[0]?.isOneEach).toBe(
      true,
    );
    const slack = (more = "") =>
      card(`message: chat\nto: "#support"${more}`, "Hi");
    expect(
      shape(`${slack("\ntogether: [Send now]")}\n${slack()}`)[0]?.isOneEach,
    ).toBe(false);
    expect(
      shape(
        `${slack("\ntogether: [Send now]")}\n${card('message: chat\nto: "#support (reply)"', "Hi")}`,
      )[0]?.isOneEach,
    ).toBe(false);
  });

  it("ends a set at a prompt, and joins a message that repeats together", () => {
    const prompt = card("message: prompt", "Find the bill");
    expect(
      shape(`${FIRST}\n${prompt}\n${POST}\n${FIRST}\n${FIRST}\n${POST}`).map(
        ({ fences }) => fences,
      ),
    ).toEqual([[0], [3, 4, 5]]);
  });

  it("holds the one still being written", () => {
    expect(
      shape(`${FIRST}\n\n\`\`\`message\n---\nmessage: post\n---\nTw`)[0]
        ?.fences,
    ).toEqual([0, "1 arriving"]);
  });
});
