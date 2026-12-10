import { describe, expect, it } from "vitest";

import { parsePalette } from "./parse-palette";

describe("parsePalette", () => {
  it("reads colors, pairs, notes and the lines that are neither", () => {
    expect(
      parsePalette(
        [
          "Primary: #2563EB (buttons and links)",
          "- **Ink:** `oklch(0.21 0.04 265)` — body text",
          "Labels: #94A3B8 on rgb(255 255 255)",
          "Check these before launch.",
        ].join("\n"),
      ),
    ).toMatchInlineSnapshot(`
      {
        "entries": [
          {
            "color": "#2563EB",
            "label": "Primary",
            "line": "Primary: #2563EB (buttons and links)",
            "note": "buttons and links",
          },
          {
            "color": "oklch(0.21 0.04 265)",
            "label": "Ink",
            "line": "- **Ink:** \`oklch(0.21 0.04 265)\` — body text",
            "note": "body text",
          },
          {
            "background": "rgb(255 255 255)",
            "color": "#94A3B8",
            "label": "Labels",
            "line": "Labels: #94A3B8 on rgb(255 255 255)",
          },
        ],
        "rest": [
          "Check these before launch.",
        ],
      }
    `);
  });
});
