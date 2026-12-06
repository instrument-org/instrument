import { describe, expect, it } from "vitest";

import { guideDeclaredIn } from "./guides";

describe("guideDeclaredIn", () => {
  it.each([
    [
      `<script type="application/json" id="instrument-page">{"kind":"guide","id":"pixquare-variations","version":3}</script>`,
      { id: "pixquare-variations" },
    ],
    [
      `<script id='instrument-page' type="application/json">\n{ "kind": "guide", "id": "a.b-c" }\n</script>`,
      { id: "a.b-c" },
    ],
    [
      `<script type="application/json" id="instrument-page">{"kind":"page","id":"x"}</script>`,
      null,
    ],
    [
      `<script type="application/json" id="instrument-page">{"kind":"guide","id":"../x"}</script>`,
      null,
    ],
    [
      `<script type="application/json" id="instrument-page">{not json</script>`,
      null,
    ],
    [`<p>No block</p>`, null],
  ])("%s", (html, expected) => {
    expect(guideDeclaredIn(html)).toEqual(expected);
  });
});
