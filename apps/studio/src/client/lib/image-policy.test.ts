import { describe, expect, it } from "vitest";

import { rendererContentSecurityPolicy } from "../../content-security-policy";
import {
  classifyImageSource,
  fileImageKinds,
  isImageKindAllowed,
  type ImageSourceKind,
  MARKDOWN_IMAGE_KINDS,
  REMOTE_HOST_SUFFIXES,
  REMOTE_HOSTS,
  UNTRUSTED_FILE_IMAGE_KINDS,
  UNTRUSTED_TASK_FILE_IMAGE_KINDS,
} from "./image-policy";

/** Whether a surface that takes `kinds` draws `src`, asked as the surfaces ask. */
function isDrawn(src: string, kinds: readonly ImageSourceKind[]) {
  return isImageKindAllowed(classifyImageSource(src), kinds);
}

describe("classifyImageSource", () => {
  it.each([
    ["data:image/png;base64,QUJD", "embedded"],
    ["DATA:IMAGE/PNG;base64,QUJD", "embedded"],
    ["  data:image/svg+xml;base64,QUJD  ", "embedded"],
    ["/output/plot.png", "task-relative"],
    ["./output/plot.png", "task-relative"],
    ["../output/plot.png", "task-relative"],
    ["instrument://photo/9F-3A/L0/001", "photo"],
    // Every other address of the app's, the file channel's among them.
    ["instrument://computer-1f/Users/sam/a.png", "rejected"],
    ["http://assets.task-1.localhost:4321/output/plot.png", "rejected"],
    ["https://github.com/o/r/p.png", "remote"],
    ["https://raw.githubusercontent.com/o/r/main/p.png", "remote"],
    ["https://images.google.com/p.png", "remote"],
    // A host the allow-list does not know.
    ["https://tracker.test/pixel.png", "web"],
    // The allowed host as a path rather than a host.
    ["https://evil.test/x.githubusercontent.com/p.png", "web"],
    // The allowed host in a query, which opens before the first slash does.
    ["https://evil.test?a=.githubusercontent.com/p.png", "web"],
    // The allowed host as a prefix of the real one.
    ["https://x.githubusercontent.com.evil.test/p.png", "web"],
  ] as const)("reads %s as %s", (src, kind) => {
    expect(classifyImageSource(src)).toBe(kind);
  });

  it.each([
    // A bare word resolves against nothing, so it is not a path on sight.
    ["output/plot.png"],
    // Protocol-relative: the one source that could name any host at all, and it
    // has to be caught before the leading slash reads as a path.
    ["//tracker.test/pixel.png"],
    // A host over plain http.
    ["http://tracker.test/pixel.png"],
    // Bytes that are not a picture.
    ["data:text/html;base64,PGI+aGk8L2I+"],
    [""],
    [undefined],
  ])("rejects %s", (src) => {
    expect(classifyImageSource(src)).toBe("rejected");
  });
});

describe("isImageKindAllowed", () => {
  // Markdown written for this reader points wherever the classifier knows a
  // source to be, since every kind it names is one such a document may mean.
  it("gives markdown every kind it can read", () => {
    for (const src of [
      "data:image/png;base64,QUJD",
      "./output/plot.png",
      "https://raw.githubusercontent.com/o/r/main/p.png",
    ]) {
      expect(isDrawn(src, MARKDOWN_IMAGE_KINDS)).toBe(true);
    }
  });

  // A notebook is a file someone else wrote. Its own pictures are embedded, so
  // the narrowest answer costs it nothing.
  it("gives an untrusted file embedded bytes and nothing else", () => {
    expect(
      isDrawn("data:image/png;base64,QUJD", UNTRUSTED_FILE_IMAGE_KINDS),
    ).toBe(true);

    for (const src of [
      "./output/plot.png",
      "http://assets.task-1.localhost:4321/p.png",
      "https://raw.githubusercontent.com/o/r/main/p.png",
    ]) {
      expect(isDrawn(src, UNTRUSTED_FILE_IMAGE_KINDS)).toBe(false);
    }
  });

  // The same file with a directory to resolve against adds the task's own
  // pictures and nothing that names an origin. A source is judged as authored,
  // which is what keeps the loopback host out: a document naming one has picked
  // that host, however much the URL it resolves to looks like a path's.
  it("gives a task's own markdown file the paths inside it", () => {
    for (const src of [
      "data:image/png;base64,QUJD",
      "./output/plot.png",
      "/output/plot.png",
      "../output/plot.png",
    ]) {
      expect(isDrawn(src, UNTRUSTED_TASK_FILE_IMAGE_KINDS)).toBe(true);
    }

    for (const src of [
      "http://assets.task-1.localhost:4321/p.png",
      "https://raw.githubusercontent.com/o/r/main/p.png",
    ]) {
      expect(isDrawn(src, UNTRUSTED_TASK_FILE_IMAGE_KINDS)).toBe(false);
    }
  });

  // Listing every kind must not be a way to say yes to anything.
  it("never admits a rejected source", () => {
    expect(
      isDrawn("https://tracker.test/pixel.png", [
        "embedded",
        "rejected",
        "remote",
        "task-relative",
      ]),
    ).toBe(false);
  });
});

describe("fileImageKinds", () => {
  const web = "https://example.test/chart.png";

  // The person's own notes draw a web image as any Markdown app does; one that
  // arrived from the internet, or one not yet read, does not.
  it.each([
    ["unmarked", true],
    ["marked", false],
    ["missing", false],
    [undefined, false],
  ] as const)("a %s file draws web images: %s", (mark, drawn) => {
    for (const relative of [true, false]) {
      expect(isDrawn(web, fileImageKinds(mark, { relative }))).toBe(drawn);
    }
  });

  it("never admits plain http, whatever the mark", () => {
    expect(
      isDrawn(
        "http://example.test/chart.png",
        fileImageKinds("unmarked", { relative: true }),
      ),
    ).toBe(false);
  });
});

// A surface that admits the `remote` kind draws these images inline, so the
// window's `img-src` must actually fetch from every host this module calls
// remote, or an allowed image draws broken. The CSP staying wider than this
// list is fine and deliberate; this only fails when the policy names a host
// the CSP refuses.
describe("the remote allowlist inside the CSP", () => {
  const sources = rendererContentSecurityPolicy({ kind: "release" })["img-src"];

  // CSP host-source matching, for the shapes this file uses: an exact
  // `https://host` and a wildcard `https://*.suffix`.
  const cspAllows = (host: string) =>
    sources.some((source) => {
      if (source === `https://${host}`) {
        return true;
      }
      const wildcard = /^https:\/\/\*(\..+)$/.exec(source)?.[1];
      return (
        wildcard !== undefined &&
        host.endsWith(wildcard) &&
        host !== wildcard.slice(1)
      );
    });

  it("found the directive", () => {
    expect(sources.length).toBeGreaterThan(0);
  });

  it.each([...REMOTE_HOSTS])("fetches from %s", (host) => {
    expect(cspAllows(host)).toBe(true);
  });

  it.each(REMOTE_HOST_SUFFIXES)("fetches from a host under %s", (suffix) => {
    expect(cspAllows(`probe${suffix}`)).toBe(true);
  });
});
