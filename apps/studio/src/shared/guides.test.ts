import { describe, expect, it } from "vitest";

import { guideCallOf, guideDeclaredIn } from "./guides";

describe("guideDeclaredIn", () => {
  it.each([
    [
      `<script type="application/json" id="instrument-page">{"kind":"guide","id":"pricing-comparison","version":3}</script>`,
      { id: "pricing-comparison" },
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

describe("guideCallOf", () => {
  it.each([
    ["a read of the steps", { op: "steps", step: 4 }, { op: "steps" }],
    ["a reset", { op: "reset", step: "plans" }, { op: "reset" }],
    [
      "a tick",
      { done: false, op: "check", step: "plans" },
      { done: false, op: "check", step: "plans" },
    ],
    [
      "a request, its title on one line",
      {
        choice: "25",
        continues: "plans",
        op: "start",
        step: "size",
        title: "Step 3 ·\n  Change the team size",
        words: "Make it for 25 seats",
      },
      {
        choice: "25",
        continues: "plans",
        op: "start",
        step: "size",
        title: "Step 3 · Change the team size",
        words: "Make it for 25 seats",
      },
    ],
    [
      "a request with a choice and a title that are not words",
      { choice: 7, op: "start", step: "size", title: {}, words: "Go" },
      { op: "start", step: "size", words: "Go" },
    ],
    [
      "a request with no words",
      { op: "start", step: "size", words: " " },
      null,
    ],
    ["a step that is not a name", { op: "check", step: {} }, null],
    ["a call the app does not make", { op: "open", url: "https://x" }, null],
    ["nothing", undefined, null],
  ])("reads %s", (_name, asked, expected) => {
    expect(guideCallOf(asked)).toEqual(expected);
  });
});
