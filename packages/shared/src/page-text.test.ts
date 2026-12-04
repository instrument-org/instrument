import { describe, expect, it } from "vitest";

import { pageTextOfFrames } from "./page-text";

describe("a page read frame by frame", () => {
  it("adds each embedded frame's text and fields after the page's, naming its site", () => {
    expect(
      pageTextOfFrames([
        {
          origin: "https://mail.example.com",
          raw: { fields: ["Search: empty"], text: "Inbox\nRe: launch plan" },
        },
        {
          origin: "https://render.example.net",
          raw: {
            fields: ['Reply (text area): "Sounds good"'],
            text: "Hi Sam,\nThe launch moves to Tuesday.",
          },
        },
      ]),
    ).toMatchInlineSnapshot(`
      "Inbox
      Re: launch plan

      [in a frame from render.example.net]
      Hi Sam,
      The launch moves to Tuesday.

      Form fields, as they are filled in now:
      Search: empty
      Reply (text area): "Sounds good" (in a frame from render.example.net)"
    `);
  });

  it("leaves out a frame with no text, or one that answered with something else", () => {
    expect(
      pageTextOfFrames([
        {
          origin: "https://page.example.com",
          raw: { fields: [], text: "Page" },
        },
        { origin: "https://ads.example.net", raw: { fields: [], text: "  " } },
        { origin: "https://odd.example.net", raw: "not a read" },
      ]),
    ).toBe("Page");
  });

  it("reads nothing when the page's own frame did not answer", () => {
    expect(
      pageTextOfFrames([
        { origin: "https://page.example.com", raw: undefined },
        {
          origin: "https://frame.example.net",
          raw: { fields: [], text: "Frame" },
        },
      ]),
    ).toBeUndefined();
  });
});
