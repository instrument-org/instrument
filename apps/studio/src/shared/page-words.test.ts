import { describe, expect, it } from "vitest";

import { type FrameRead, pageWordsOfFrames } from "./page-words";

const PAGE = "https://mail.example.com";
const BODY = "https://render.example.net";

const frame = (
  origin: string,
  words: { focus: string; selection: string },
  { focused = false } = {},
): FrameRead => ({ focused, main: origin === PAGE, origin, raw: words });

describe("what a message can refer to on a page with embedded frames", () => {
  it("takes the selection in the embedded frame the keyboard is in", () => {
    expect(
      pageWordsOfFrames([
        frame(PAGE, { focus: "", selection: "" }),
        frame(
          BODY,
          { focus: "", selection: " The launch moves to Tuesday. " },
          { focused: true },
        ),
      ]),
    ).toEqual({ selection: "The launch moves to Tuesday." });
  });

  it("names the frame's site for a control in an embedded frame", () => {
    expect(
      pageWordsOfFrames([
        frame(PAGE, { focus: "", selection: "" }),
        frame(
          BODY,
          { focus: 'the textarea "Reply", which is empty', selection: "" },
          { focused: true },
        ),
      ]),
    ).toEqual({
      focus:
        'the textarea "Reply", which is empty in a frame from render.example.net',
    });
  });

  it("prefers the page's own selection to one left behind in a frame the keyboard is not in", () => {
    expect(
      pageWordsOfFrames([
        frame(PAGE, { focus: "", selection: "Inbox" }, { focused: true }),
        frame(BODY, { focus: "", selection: "older words" }),
      ]),
    ).toEqual({ selection: "Inbox" });
  });

  it("finds a selection in a frame when the keyboard has left the page", () => {
    expect(
      pageWordsOfFrames([
        frame(PAGE, { focus: "", selection: "" }, { focused: true }),
        frame(BODY, { focus: "", selection: "Tuesday" }),
      ]),
    ).toEqual({ selection: "Tuesday" });
  });

  it("reads nothing from a frame that answered with something else", () => {
    expect(
      pageWordsOfFrames([
        { focused: true, main: true, origin: PAGE, raw: null },
      ]),
    ).toEqual({});
  });
});
