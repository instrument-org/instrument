import { expect, it } from "vitest";

import { markdownSheetHtml } from "./markdown-sheet";

it.each([
  ["See [[2026-12-10]] today.", "<p>See <a>2026-12-10</a> today.</p>"],
  ["See [[📣 Posts|Launch notes]].", "<p>See <a>Launch notes</a>.</p>"],
  ["![[Other note]]", "<p><a>Other note</a></p>"],
  ["![[pic.png]]", "<p>![[pic.png]]</p>"],
  [
    "Some ==key **words**== here",
    "<p>Some <mark>key <strong>words</strong></mark> here</p>",
  ],
  ["a == b == c and ===x===", "<p>a == b == c and ===x===</p>"],
  ["H~2~O in ~5 min, ~~gone~~", "<p>H~2~O in ~5 min, <del>gone</del></p>"],
])("draws %j as the file editor reads it", async (markdown, html) => {
  expect((await markdownSheetHtml(markdown)).trim()).toBe(html);
});
