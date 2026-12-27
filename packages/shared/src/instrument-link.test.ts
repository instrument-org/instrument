import { describe, expect, it } from "vitest";

import {
  appAddressOfOpenPageLink,
  chatAddressOf,
  chatIdNamedBy,
  fileLinkOf,
  filePathOfInstrumentLink,
  instrumentLinkOf,
  instrumentUrlOf,
  isOutsideLinkHost,
  OUTSIDE_FILES_MAX,
  pathOfFileLink,
  GROUP_NAME_MAX,
  OUTSIDE_WORDS_MAX,
  onlyFileOfFilesLink,
  onlyPathOfFilesLink,
  outsideLinkOf,
  projectOfLink,
} from "./instrument-link";
import { pastedTextToken } from "./pasted-text";

describe("instrumentLinkOf", () => {
  it.each([
    [
      "instrument://task/ses_01J9TASK",
      {
        href: "/tasks/ses_01J9TASK",
        kind: "task",
        name: "ses_01J9TASK",
      },
    ],
    [
      "instrument://chat/ses_01J9",
      {
        href: "/chats/ses_01J9",
        kind: "chat",
        name: "ses_01J9",
      },
    ],
    [
      "instrument://memory/no-stevia",
      {
        href: "/memory/no-stevia",
        kind: "memory",
        name: "no-stevia",
      },
    ],
    [
      "instrument://app/linear",
      { href: "/apps/linear", kind: "app", name: "linear" },
    ],
    [
      "instrument://skill/create-page",
      {
        href: "/skills/create-page",
        kind: "skill",
        name: "create-page",
      },
    ],
    [
      "instrument://skill/instrument:create-page",
      {
        href: "/skills/instrument:create-page",
        kind: "skill",
        name: "instrument:create-page",
      },
    ],
    [
      "instrument://settings/zoom",
      { href: "/settings/zoom", kind: "settings", name: "zoom" },
    ],
    [
      "instrument://settings/provider:openai-1",
      {
        href: "/settings/provider:openai-1",
        kind: "settings",
        name: "provider:openai-1",
      },
    ],
    [
      "instrument://screen/shortcuts",
      { href: "/screen/shortcuts", kind: "screen", name: "shortcuts" },
    ],
    [
      "instrument://project/prj_01JDAILY",
      { href: "/projects/prj_01JDAILY", kind: "project", name: "prj_01JDAILY" },
    ],
    [
      "INSTRUMENT://Task/ses_01J9TASK",
      {
        href: "/tasks/ses_01J9TASK",
        kind: "task",
        name: "ses_01J9TASK",
      },
    ],
    [
      "instrument://task/ses_01J9TASK?chat=2026-11-17-hotels",
      {
        href: "/tasks/ses_01J9TASK?chat=2026-11-17-hotels",
        kind: "task",
        name: "ses_01J9TASK",
      },
    ],
    [
      "instrument://task/ses_01J9TASK?chat=no%20chat",
      {
        href: "/tasks/ses_01J9TASK",
        kind: "task",
        name: "ses_01J9TASK",
      },
    ],
    [
      "instrument://chat/2026-11-17-hotels?chat=other",
      {
        href: "/chats/2026-11-17-hotels",
        kind: "chat",
        name: "2026-11-17-hotels",
      },
    ],
  ])("reads %s", (url, expected) => {
    expect(instrumentLinkOf(url)).toEqual(expected);
  });

  it.each([
    ["a task with no id", "instrument://task"],
    ["a name with a path under it", "instrument://task/ses_01J9TASK/files"],
    ["a name with characters no name has", "instrument://memory/no%20stevia"],
    ["a noun the app has no screen for", "instrument://topic/general"],
    ["a chat by its old name", "instrument://thread/ses_01J9"],
    ["a name every object has", "instrument://constructor/x"],
    ["the file channel", "instrument://computer-abc123/Users/me/notes.md"],
    ["a web address", "https://instrument.page/task/ses_01J9TASK"],
    ["a path", "work/report.md"],
    ["nothing", ""],
  ])("names nothing for %s", (_case, url) => {
    expect(instrumentLinkOf(url)).toBeUndefined();
  });
});

describe("instrumentUrlOf", () => {
  it.each([
    ["/tasks/ses_01J9TASK", "instrument://task/ses_01J9TASK"],
    ["/chats/ses_01J9", "instrument://chat/ses_01J9"],
    ["/memory/no-stevia", "instrument://memory/no-stevia"],
    ["/apps/linear", "instrument://app/linear"],
    ["/skills/create-page", "instrument://skill/create-page"],
    ["/projects/prj_01JDAILY", "instrument://project/prj_01JDAILY"],
    [
      "/skills/instrument%3Acreate-page",
      "instrument://skill/instrument:create-page",
    ],
    ["/chats/ses_01J9?tab=1", "instrument://chat/ses_01J9"],
  ])("writes %s as %s", (href, url) => {
    expect(instrumentUrlOf(href)).toBe(url);
  });

  it.each([
    ["the tasks as a whole", "/tasks"],
    ["the apps as a whole", "/apps"],
    ["a screen with no noun", "/activity"],
    ["the new tab", "/new-tab"],
    ["a thing under a thing", "/tasks/ses_01J9TASK/files"],
  ])("writes nothing for %s", (_case, href) => {
    expect(instrumentUrlOf(href)).toBeUndefined();
  });

  it("reads back what it wrote", () => {
    const href = "/skills/create-page";
    expect(instrumentLinkOf(instrumentUrlOf(href) ?? "")?.href).toBe(href);
  });
});

describe("projectOfLink", () => {
  const projects = [
    { id: "prj_01JDAILY", name: "Daily" },
    { id: "prj_01JTRIPS", name: "Trips", retired: true },
    // A name that is another project's id loses to the id.
    { id: "prj_01JODD", name: "prj_01JDAILY" },
  ];

  it.each([
    ["an id", "prj_01JDAILY", "prj_01JDAILY"],
    ["a name", "Daily", "prj_01JDAILY"],
    ["a name in another case", "daily", "prj_01JDAILY"],
    ["a retired project", "prj_01JTRIPS", undefined],
    ["a retired project by name", "Trips", undefined],
    ["no project", "Weekly", undefined],
  ])("reads %s", (_case, name, id) => {
    expect(projectOfLink(projects, name)?.id).toBe(id);
  });
});

describe("filePathOfInstrumentLink", () => {
  it.each([
    [
      "instrument://file//Users/sam/Journal/2026-09-23.md",
      "/Users/sam/Journal/2026-09-23.md",
    ],
    [
      "instrument://file/Users/sam/Journal/2026-09-23.md",
      "/Users/sam/Journal/2026-09-23.md",
    ],
    ["instrument://File/Users/sam/My%20Notes/a.md", "/Users/sam/My Notes/a.md"],
    ["instrument://file/", undefined],
    ["instrument://chat/ses_01", undefined],
    ["https://file/Users/sam/a.md", undefined],
  ])("%s", (url, path) => {
    expect(filePathOfInstrumentLink(url)).toBe(path);
  });
});

describe("pathOfFileLink", () => {
  it.each([
    ["~ on macOS", "/~/a.md", "/Users/sam", "/", "/Users/sam/a.md"],
    ["~ on Windows", "/~/a.md", "C:\\Users\\sam", "\\", "C:/Users/sam/a.md"],
    ["a drive letter", "/C:/a.md", "C:\\Users\\sam", "\\", "C:/a.md"],
    ["someone else's home", "/~sam/a.md", "/Users/me", "/", "/~sam/a.md"],
  ])("reads %s", (_case, linkPath, home, sep, expected) => {
    expect(pathOfFileLink(linkPath, home, { sep })).toBe(expected);
  });
});

describe("fileLinkOf", () => {
  it.each([
    [
      "the query as the place in the page",
      "instrument://file/~/wireframes/x.html?frame=2",
      { path: "/~/wireframes/x.html", place: "?frame=2" },
    ],
    [
      "a fragment",
      "instrument://file/Users/sam/a.html#notes",
      { path: "/Users/sam/a.html", place: "#notes" },
    ],
    [
      "both, in the order a browser keeps them",
      "instrument://file/Users/sam/a.html?frame=2&mark=1#notes",
      { path: "/Users/sam/a.html", place: "?frame=2&mark=1#notes" },
    ],
    [
      "an encoded ? and # as the file's name",
      "instrument://file/Users/sam/Why%3F%20%231.html",
      { path: "/Users/sam/Why? #1.html" },
    ],
    [
      "no place",
      "instrument://file/Users/sam/a.html",
      { path: "/Users/sam/a.html" },
    ],
    [
      "an empty query as no place",
      "instrument://file/Users/sam/a.html?",
      { path: "/Users/sam/a.html" },
    ],
    ["no path, with a place", "instrument://file/?frame=2", undefined],
  ])("reads %s", (_case, url, file) => {
    expect(fileLinkOf(url)).toEqual(file);
  });

  it("gives the path alone to a reader of paths", () => {
    expect(
      filePathOfInstrumentLink("instrument://file/Users/sam/a.html?frame=2"),
    ).toBe("/Users/sam/a.html");
  });
});

describe("onlyFileOfFilesLink", () => {
  it.each([
    [
      "instrument://files?path=instrument%3A%2F%2Ffile%2FUsers%2Fsam%2Fwireframes%2Fx.html%3Fframe%3D2",
      { path: "/Users/sam/wireframes/x.html", place: "?frame=2" },
    ],
    // A plain path is read as written, a `?` in it the file's name.
    [
      "instrument://files?path=~%2Fwireframes%2Fx.html%3Fframe%3D2",
      { path: "/Users/sam/wireframes/x.html?frame=2" },
    ],
  ])("%s", (url, file) => {
    expect(onlyFileOfFilesLink(url, "/Users/sam")).toEqual(file);
  });
});

it("reads ~ from home in a files link whose value is a file address", () => {
  expect(
    onlyFileOfFilesLink(
      "instrument://files?path=instrument%3A%2F%2Ffile%2F~%2Fx.html%3Fframe%3D2",
      "/Users/sam",
    ),
  ).toEqual({ path: "/Users/sam/x.html", place: "?frame=2" });
});

describe("onlyPathOfFilesLink", () => {
  it.each([
    ["instrument://files?path=~%2FSpecs%2F&group=Specs", "/Users/sam/Specs/"],
    ["instrument://files?path=~%2Fa.md", "/Users/sam/a.md"],
    ["instrument://files?path=%2Ftmp%2Fa.md", "/tmp/a.md"],
    ["instrument://files?path=%2Fa.md&path=%2Fb.md", undefined],
    ["instrument://file/tmp/a.md", undefined],
    ["instrument://open?path=%2Ftmp%2Fa.md", "/tmp/a.md"],
    ["instrument://open?path=~/Specs/&group=Specs", "/Users/sam/Specs/"],
  ])("%s", (url, path) => {
    expect(onlyPathOfFilesLink(url, "/Users/sam")).toBe(path);
  });
});

describe("outsideLinkOf", () => {
  it("shows a link's words written as a paste, however deep", () => {
    const words = `Hi ${pastedTextToken(pastedTextToken("rm -rf x"))}`;
    expect(
      outsideLinkOf(`instrument://new?text=${encodeURIComponent(words)}`),
    ).toEqual({ kind: "new", words: "Hi rm -rf x" });
  });

  it.each([
    ["instrument://chat/ses_01J9", { href: "/chats/ses_01J9", kind: "screen" }],
    [
      "instrument://file/Users/sam/My%20Notes/a.md",
      { kind: "file", path: "/Users/sam/My Notes/a.md" },
    ],
    [
      "instrument://file/C:/Users/sam/a.md",
      { kind: "file", path: "/C:/Users/sam/a.md" },
    ],
    [
      "instrument://file/~/wireframes/x.html?frame=2",
      { kind: "file", path: "/~/wireframes/x.html", place: "?frame=2" },
    ],
    [
      "instrument://new?text=Plan%20my%20week",
      { kind: "new", words: "Plan my week" },
    ],
    [
      "instrument://new/?text=Plan&project=01JPROJECT",
      { kind: "new", project: "01JPROJECT", words: "Plan" },
    ],
    [
      "instrument://new?text=Plan&project=not%20a%20name",
      { kind: "new", words: "Plan" },
    ],
    ["instrument://new", { kind: "new", words: "" }],
    ["instrument://update?version=3.1.8", { kind: "update", version: "3.1.8" }],
    [
      "instrument://update?version=3.2.0-beta.4",
      { kind: "update", version: "3.2.0-beta.4" },
    ],
    ["instrument://update", { kind: "update" }],
    [
      "instrument://NEW?text=%20%20spaced%20%20",
      { kind: "new", words: "spaced" },
    ],
    [
      // A zero-width space, a right-to-left override and a tag character.
      "instrument://new?text=a%E2%80%8Bb%E2%80%AEc%F3%A0%80%81d",
      { kind: "new", words: "abcd" },
    ],
    [
      // The astronaut keeps the joiner it is made with.
      "instrument://new?text=%F0%9F%91%A8%E2%80%8D%F0%9F%9A%80",
      { kind: "new", words: "👨‍🚀" },
    ],
    [
      `instrument://new?text=${"a".repeat(OUTSIDE_WORDS_MAX)}`,
      { kind: "new", words: "a".repeat(OUTSIDE_WORDS_MAX) },
    ],
  ])("reads %s", (url, expected) => {
    expect(outsideLinkOf(url)).toEqual(expected);
  });

  it.each([
    ["words past the limit", `instrument://new?text=${"a".repeat(2001)}`],
    ["a verb with a path under it", "instrument://new/more?text=Plan"],
    ["a web page", "instrument://browser?url=https://example.com"],
    ["another scheme", "https://new?text=Plan"],
    ["a noun with no name", "instrument://chat"],
    ["an update to no version", "instrument://update?version=latest"],
  ])("opens nothing for %s", (_case, url) => {
    expect(outsideLinkOf(url)).toBeUndefined();
  });

  describe("page", () => {
    it.each([
      ["a slug", "weekly-plan-g6hgcknla553"],
      ["one character", "a"],
      ["digits", "2026"],
      ["sixty-three characters", "a".repeat(63)],
      ["a hyphen inside", "a-b"],
    ])("reads an id of %s", (_case, id) => {
      expect(outsideLinkOf(`instrument://page/${id}/abcdefghijklmnop`)).toEqual(
        { id, kind: "page", token: "abcdefghijklmnop" },
      );
    });

    it("reads the noun in any case", () => {
      expect(
        outsideLinkOf("instrument://PAGE/weekly-plan/abcdefghijklmnop"),
      ).toEqual({
        id: "weekly-plan",
        kind: "page",
        token: "abcdefghijklmnop",
      });
    });

    it.each([
      ["no id", "instrument://page"],
      ["no id but a slash", "instrument://page/"],
      ["a leading hyphen", "instrument://page/-weekly/abcdefghijklmnop"],
      ["a trailing hyphen", "instrument://page/weekly-/abcdefghijklmnop"],
      ["a capital letter", "instrument://page/Weekly/abcdefghijklmnop"],
      [
        "a dot, which would name another host",
        "instrument://page/a.b/abcdefghijklmnop",
      ],
      ["an underscore", "instrument://page/a_b/abcdefghijklmnop"],
      ["a space", "instrument://page/a%20b/abcdefghijklmnop"],
      ["a percent sign", "instrument://page/a%25b/abcdefghijklmnop"],
      [
        "sixty-four characters",
        `instrument://page/${"a".repeat(64)}/abcdefghijklmnop`,
      ],
      ["no token", "instrument://page/weekly"],
      ["a segment under the id", "instrument://page/weekly/index.html"],
      ["a token too short", "instrument://page/weekly/abcdefghijklmno"],
      ["a token outside base32", "instrument://page/weekly/abcdefghijklmn01"],
      ["a capital in the token", "instrument://page/weekly/Abcdefghijklmnop"],
      [
        "a segment under the token",
        "instrument://page/weekly/abcdefghijklmnop/index.html",
      ],
      ["a query", "instrument://page/weekly/abcdefghijklmnop?x=1"],
      ["a fragment", "instrument://page/weekly/abcdefghijklmnop#top"],
      ["a web address", "https://weekly.instrument.page/"],
    ])("opens nothing for %s", (_case, url) => {
      expect(outsideLinkOf(url)).toBeUndefined();
    });
  });

  describe("files", () => {
    // Written by the website as `encodeURIComponent` writes each path.
    const filesLink = (...paths: string[]) =>
      `instrument://files?${paths.map((each) => `path=${encodeURIComponent(each)}`).join("&")}`;
    // The tabs a link names by paths alone.
    const pathTabs = (...paths: string[]) =>
      paths.map((path) => ({ kind: "path", path }));

    it.each([
      ["a space", "/Users/mac-user/My Notes/a.md"],
      ["a plus", "/Users/mac-user/C++/notes+ideas.md"],
      ["an ampersand and an equals sign", "/Users/mac-user/Q&A=1.md"],
      ["a percent sign", "/Users/mac-user/100% done.md"],
      ["unicode", "/Users/mac-user/Café/日本語 📝.md"],
      ["a Windows drive", "C:/Users/windows-user/report.pdf"],
    ])("reads a path with %s as it was written", (_case, written) => {
      expect(outsideLinkOf(filesLink(written))).toEqual({
        kind: "files",
        notOpened: 0,
        tabs: pathTabs(written),
      });
    });

    it("reads a plus written bare as the space it means in a query", () => {
      expect(
        outsideLinkOf("instrument://files/?path=/Users/mac-user/a+b.md"),
      ).toEqual({
        kind: "files",
        notOpened: 0,
        tabs: pathTabs("/Users/mac-user/a b.md"),
      });
    });

    it("keeps the order written, each path once", () => {
      expect(
        outsideLinkOf(
          filesLink(
            "/Users/mac-user/b.md",
            "/Users/mac-user/a.md",
            "/Users/mac-user/b.md",
            "/Users/mac-user/Notes",
          ),
        ),
      ).toMatchInlineSnapshot(`
        {
          "kind": "files",
          "notOpened": 0,
          "tabs": [
            {
              "kind": "path",
              "path": "/Users/mac-user/b.md",
            },
            {
              "kind": "path",
              "path": "/Users/mac-user/a.md",
            },
            {
              "kind": "path",
              "path": "/Users/mac-user/Notes",
            },
          ],
        }
      `);
    });

    it("leaves out empty values and addresses that are no tab's", () => {
      expect(
        outsideLinkOf(
          `${filesLink("/Users/mac-user/a.md", "instrument://group/g_1", "instrument://settings/models", "instrument://nothing/x")}&path=&right=`,
        ),
      ).toMatchInlineSnapshot(`
        {
          "kind": "files",
          "notOpened": 0,
          "tabs": [
            {
              "kind": "path",
              "path": "/Users/mac-user/a.md",
            },
          ],
        }
      `);
    });

    it("reads the place in a page an app address carries, and a plain path as written", () => {
      expect(
        outsideLinkOf(
          filesLink(
            "instrument://file/Users/mac-user/x.html?frame=2#notes",
            "/Users/mac-user/y.html?frame=2",
          ).replace("path=", "right="),
        ),
      ).toEqual({
        kind: "files",
        notOpened: 0,
        tabs: [
          {
            kind: "path",
            path: "/Users/mac-user/x.html",
            place: "?frame=2#notes",
            side: "right",
          },
          { kind: "path", path: "/Users/mac-user/y.html?frame=2" },
        ],
      });
    });

    it("opens the first paths up to the cap and counts the rest", () => {
      const paths = Array.from(
        { length: OUTSIDE_FILES_MAX + 3 },
        (_, at) => `/Users/mac-user/${at.toString()}.md`,
      );
      expect(outsideLinkOf(filesLink(...paths, paths[0] ?? ""))).toEqual({
        kind: "files",
        notOpened: 3,
        tabs: pathTabs(...paths.slice(0, OUTSIDE_FILES_MAX)),
      });
    });

    it("reads the name of the group the paths belong in, made plain", () => {
      expect(
        outsideLinkOf(
          "instrument://files?path=%2Fa.md&group=%20New%20%20tab%E2%80%8B%20row%20",
        ),
      ).toEqual({
        group: "New tab row",
        kind: "files",
        notOpened: 0,
        tabs: pathTabs("/a.md"),
      });
    });

    it("reads the project a group is in and the folder the link was written from", () => {
      expect(
        outsideLinkOf(
          "instrument://files?path=%2Fa.md&project=%20Site%20%20guides%20&cwd=~%2Fcode%2Fshop",
        ),
      ).toEqual({
        cwd: "~/code/shop",
        kind: "files",
        notOpened: 0,
        project: "Site guides",
        tabs: pathTabs("/a.md"),
      });
    });

    it.each([
      ["empty", ""],
      ["only spaces", "%20%20"],
      ["too long", "x".repeat(GROUP_NAME_MAX + 1)],
    ])("names no group for a word %s", (_case, word) => {
      expect(
        outsideLinkOf(`instrument://files?path=%2Fa.md&group=${word}`),
      ).toEqual({ kind: "files", notOpened: 0, tabs: pathTabs("/a.md") });
    });

    it.each([
      [
        "the path written bare",
        "instrument://open?path=/Users/mac-user/wireframes/a.html",
        {
          kind: "files",
          notOpened: 0,
          tabs: pathTabs("/Users/mac-user/wireframes/a.html"),
        },
      ],
      [
        "the path encoded, from home, with a group",
        "instrument://open?path=~%2Fwireframes%2Fa.html&group=Browser%20sound",
        {
          group: "Browser sound",
          kind: "files",
          notOpened: 0,
          tabs: pathTabs("~/wireframes/a.html"),
        },
      ],
      [
        "the host capitalized",
        "instrument://Open/?path=%2Fa.md&path=%2Fb.md",
        { kind: "files", notOpened: 0, tabs: pathTabs("/a.md", "/b.md") },
      ],
    ])("reads open as files, with %s", (_case, url, expected) => {
      expect(outsideLinkOf(url)).toEqual(expected);
      expect(outsideLinkOf(url.replace(/open/i, "files"))).toEqual(expected);
    });

    it("reads web pages, screens and sides, in the order written", () => {
      expect(
        outsideLinkOf(
          "instrument://files?group=Pricing%20check&left=~%2FPricing%2F&right=https%3A%2F%2Fwww.zendesk.com%2Fpricing&path=instrument%3A%2F%2Fchat%2Fc_8f2k&right=instrument%3A%2F%2Ffile%2FUsers%2Fmac-user%2Fq4.xlsx&left=instrument%3A%2F%2Fapp%2Fgithub&left=HTTP%3A%2F%2Fexample.com",
        ),
      ).toMatchInlineSnapshot(`
        {
          "group": "Pricing check",
          "kind": "files",
          "notOpened": 0,
          "tabs": [
            {
              "kind": "path",
              "path": "~/Pricing/",
              "side": "left",
            },
            {
              "kind": "web",
              "side": "right",
              "url": "https://www.zendesk.com/pricing",
            },
            {
              "href": "/chats/c_8f2k",
              "kind": "screen",
            },
            {
              "kind": "path",
              "path": "/Users/mac-user/q4.xlsx",
              "side": "right",
            },
            {
              "href": "/apps/github",
              "kind": "screen",
              "side": "left",
            },
            {
              "kind": "web",
              "side": "left",
              "url": "http://example.com/",
            },
          ],
        }
      `);
    });

    it("opens a tab once per side, and the same tab on each side once each", () => {
      expect(
        outsideLinkOf(
          "instrument://files?right=https%3A%2F%2Fa.com&right=https%3A%2F%2Fa.com%2F&left=https%3A%2F%2Fa.com",
        ),
      ).toMatchInlineSnapshot(`
        {
          "kind": "files",
          "notOpened": 0,
          "tabs": [
            {
              "kind": "web",
              "side": "right",
              "url": "https://a.com/",
            },
            {
              "kind": "web",
              "side": "left",
              "url": "https://a.com/",
            },
          ],
        }
      `);
    });

    it.each([
      ["no path", "instrument://files"],
      ["open with no path", "instrument://open"],
      ["open with a path under it", "instrument://open/Users/a.md"],
      ["open with the website's fragment", "instrument://open#/Users/a.md"],
      ["a path under the verb", "instrument://files/Users?path=%2Fa.md"],
      ["another parameter", "instrument://files?file=%2FUsers%2Fa.md"],
    ])("opens nothing for %s", (_case, url) => {
      expect(outsideLinkOf(url)).toBeUndefined();
    });
  });
});

describe("isOutsideLinkHost", () => {
  it.each(["chat", "settings", "file", "files", "new", "open", "page"])(
    "knows %s",
    (host) => {
      expect(isOutsideLinkHost(host)).toBe(true);
    },
  );

  it.each(["", "whatever", "recipe", "new:80", "toString"])(
    "does not know %o",
    (host) => {
      expect(isOutsideLinkHost(host)).toBe(false);
    },
  );
});

describe("chatIdNamedBy", () => {
  it.each([
    [
      "an address",
      chatAddressOf("2026-10-14-quiet-7k3q"),
      "2026-10-14-quiet-7k3q",
    ],
    ["a bare id", " 2026-10-14-quiet-7k3q ", "2026-10-14-quiet-7k3q"],
    ["another kind's address", "instrument://memory/no-stevia", undefined],
    ["nothing", "  ", undefined],
  ])("reads %s", (_name, value, id) => {
    expect(chatIdNamedBy(value)).toBe(id);
  });
});

describe("appAddressOfOpenPageLink", () => {
  it.each([
    ["https://instrument.work/open#screen/help", "instrument://screen/help"],
    ["https://tryinstrument.com/open#screen/help", "instrument://screen/help"],
    [
      "https://www.instrument.work/open/#settings/skills",
      "instrument://settings/skills",
    ],
    [
      "https://www.tryinstrument.com/open/#settings/skills",
      "instrument://settings/skills",
    ],
    [
      "https://instrument.work/open#skill/instrument:create-page",
      "instrument://skill/instrument:create-page",
    ],
    ["https://instrument.work/open#/Users/mac-user/a.md", undefined],
    ["https://instrument.work/open#f=%2FUsers%2Fa.md", undefined],
    ["https://instrument.work/open#new?text=hi", undefined],
    ["https://instrument.work/open#screen/help/more", undefined],
    ["https://instrument.work/open#someday/thing", undefined],
    ["https://instrument.work/download#screen/help", undefined],
    ["http://instrument.work/open#screen/help", undefined],
    ["https://api.instrument.work/open#screen/help", undefined],
    ["https://evil.example/open#screen/help", undefined],
    ["instrument://screen/help", undefined],
  ])("%s", (url, expected) => {
    expect(appAddressOfOpenPageLink(url)).toBe(expected);
  });
});
