import { describe, expect, it } from "vitest";

import {
  VIEWER_META_POLICY,
  ViewerManifestSchema,
  withViewerBridge,
} from "./viewers";

const shape = (html: string) =>
  html.replace(/<script>[^\n]*?<\/script>/, "<script>bridge</script>");

describe("withViewerBridge", () => {
  it.each([
    [
      "into the head",
      '<!doctype html><html><head lang="en"><title>x</title>',
      '<!doctype html><html><head lang="en"><script>bridge</script><title>x</title>',
    ],
    [
      "after the doctype",
      "<!doctype html>\n<p>no head</p>",
      "<!doctype html><script>bridge</script>\n<p>no head</p>",
    ],
    ["at the top", "<p>bare</p>", "<script>bridge</script><p>bare</p>"],
  ])("puts the bridge %s, on one line", (_where, html, expected) => {
    expect(shape(withViewerBridge(html))).toBe(expected);
  });

  it("puts a written policy ahead of the bridge", () => {
    expect(
      withViewerBridge("<head></head>", VIEWER_META_POLICY).indexOf("<meta"),
    ).toBe("<head>".length);
  });
});

describe("ViewerManifestSchema", () => {
  it("reads extensions without the dot, lowercased", () => {
    expect(
      ViewerManifestSchema.parse({ extensions: [".PX", "ase"], name: "Pixel" })
        .extensions,
    ).toEqual(["px", "ase"]);
  });

  it.each([
    [true, true],
    [false, false],
    ["yes", undefined],
  ])("takes edits %o as %o", (edits, expected) => {
    expect(
      ViewerManifestSchema.parse({ edits, extensions: ["px"], name: "Pixel" })
        .edits,
    ).toBe(expected);
  });

  it.each([
    ["icon.svg", "icon.svg"],
    ["Icon.PNG", "Icon.PNG"],
    ["../icon.svg", undefined],
    ["art/icon.svg", undefined],
    [".icon.svg", undefined],
    ["index.html", undefined],
  ])("takes the icon %o as %o", (icon, expected) => {
    expect(
      ViewerManifestSchema.parse({ extensions: ["px"], icon, name: "Pixel" })
        .icon,
    ).toBe(expected);
  });

  it.each([
    ["sample.px", "sample.px"],
    ["../sample.px", undefined],
    ["art/sample.px", undefined],
  ])("takes the sample %o as %o", (sample, expected) => {
    expect(
      ViewerManifestSchema.parse({ extensions: ["px"], name: "Pixel", sample })
        .sample,
    ).toBe(expected);
  });
});
