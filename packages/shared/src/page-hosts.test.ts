import { describe, expect, it } from "vitest";

import { pageStandsAlone } from "./page-hosts";

describe("pageStandsAlone", () => {
  it.each([
    [
      "styles on its site's own path",
      `<link rel="stylesheet" href="/w/load.php?modules=site.styles">`,
    ],
    [
      "a script on another host by the page's scheme",
      `<script src='//upload.wikimedia.org/x.js'></script>`,
    ],
    [
      "a script on another web host",
      `<script src=https://www.youtube.com/s/player/base.js></script>`,
    ],
  ])("is false for a page with %s", (_kind, html) => {
    expect(pageStandsAlone(`<!doctype html><head>${html}</head>`)).toBe(false);
  });

  it.each([
    ["inline styles and scripts", `<style>h1{}</style><script>go()</script>`],
    [
      "the page hosts' fonts and libraries",
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><script src="https://cdn.jsdelivr.net/npm/x@1/x.js"></script>`,
    ],
    [
      "files beside it and pictures from the web",
      `<link rel="stylesheet" href="style.css"><script src="./app.js"></script><img src="https://upload.wikimedia.org/dog.jpg">`,
    ],
    [
      "a script elsewhere it draws without",
      `<script async src="https://instrument.work/page.js"></script><script defer src="/x.js"></script>`,
    ],
    [
      "a site's path on a link that is not a stylesheet",
      `<link rel="icon" href="/favicon.ico">`,
    ],
  ])("is true for a page with %s", (_kind, html) => {
    expect(pageStandsAlone(`<!doctype html><head>${html}</head>`)).toBe(true);
  });
});
