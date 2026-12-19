import { describe, expect, it } from "vitest";

import { fileUrlOf, hostPathOfFileUrl } from "./file-url";

describe("fileUrlOf", () => {
  it.each([
    ["/Users/casey/a b.html", "file:///Users/casey/a%20b.html"],
    ["/Users/casey/back\\slash.html", "file:///Users/casey/back%5Cslash.html"],
    ["C:\\Users\\casey\\a.html", "file:///C%3A/Users/casey/a.html"],
    ["C:/Users/casey/a.html", "file:///C%3A/Users/casey/a.html"],
    ["\\\\server\\share\\doc.html", "file://server/share/doc.html"],
    ["\\\\server\\share/a b.html", "file://server/share/a%20b.html"],
  ])("%j → %j", (hostPath, url) => {
    expect(fileUrlOf(hostPath)).toBe(url);
  });
});

describe("hostPathOfFileUrl", () => {
  it.each([
    ["file:///Users/casey/a%20b.html", "/Users/casey/a b.html"],
    ["file:///C%3A/Users/casey/a.html", "C:\\Users\\casey\\a.html"],
    ["file:///C:/", "C:\\"],
    ["file:///C:", "C:\\"],
    ["file://server/share/doc.html", "\\\\server\\share\\doc.html"],
    ["file://localhost/Users/casey", "/Users/casey"],
    ["https://example.com/a", undefined],
  ])("%j → %j", (url, hostPath) => {
    expect(hostPathOfFileUrl(url)).toBe(hostPath);
  });

  it.each([
    "/Users/casey/a b.html",
    "C:\\Users\\casey\\a.html",
    "\\\\server\\share\\doc.html",
  ])("reads %j back from its address", (hostPath) => {
    expect(hostPathOfFileUrl(fileUrlOf(hostPath))).toBe(hostPath);
  });
});
