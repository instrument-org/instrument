import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fileHref, folderHref } from "@/shared/computer-href";
import { segmentsOf } from "@/shared/window/host-path";

import { outsideOpensOf, tabHrefOfAsk } from "../windows/app-window-asks";
import {
  asksOfOutsideLink,
  linkShapeOf,
  createArrivalOrder,
  createLinkGate,
  openOutsideLink,
  readOutsideLink,
} from "./outside-links";

// A link from outside can come from any site the person visits, so it puts
// something in front of them and nothing more: no path past a plain
// absolute one, no refused place, and no downloaded page run straight from
// a link.

let folder: string;

// Resolves a path with no drive onto the current one, as on a Windows
// computer; `path.win32` has no current drive to add on a Mac or Linux.
const windowsPaths = {
  ...path.win32,
  resolve: (...segments: string[]) => path.win32.resolve("C:\\", ...segments),
};

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "outside-links-"));
  await fs.mkdir(path.join(folder, "Notes"));
  await fs.writeFile(path.join(folder, "plan.md"), "");
});

afterAll(async () => {
  await fs.rm(folder, { force: true, recursive: true });
});

/** A link to a path on this computer, a Windows one's drive first. */
const linkTo = (hostPath: string) =>
  `instrument://file/${encodeURI(segmentsOf(hostPath).join("/"))}`;

const allowed = () => Promise.resolve(false);
const marked = () => Promise.resolve(true);
/** A path made up for a test, read as a file that is there. */
const aFile = (): Promise<"other"> => Promise.resolve("other");

describe("asksOfOutsideLink", () => {
  it("opens a screen a noun names", async () => {
    expect(await asksOfOutsideLink("instrument://chat/ses_01J9")).toEqual([
      {
        href: "/chats/ses_01J9",
        type: "openScreen",
      },
    ]);
  });

  it("starts a new chat with the words", async () => {
    expect(
      await asksOfOutsideLink("instrument://new?text=Plan%20my%20week"),
    ).toEqual([{ type: "newChat", words: "Plan my week" }]);
  });

  it("asks the window to check for updates with the version a link names", async () => {
    expect(
      await asksOfOutsideLink("instrument://update?version=3.1.8"),
    ).toEqual([{ type: "checkForUpdates", version: "3.1.8" }]);
  });

  it("opens a file, and a folder in Files", async () => {
    const url = (name: string) => linkTo(path.join(folder, name));
    expect(
      await asksOfOutsideLink(url("plan.md"), { isRefused: allowed }),
    ).toEqual([{ hostPath: path.join(folder, "plan.md"), type: "openFile" }]);
    expect(
      await asksOfOutsideLink(url("Notes"), { isRefused: allowed }),
    ).toMatchObject([{ type: "openScreen" }]);
  });

  it("opens a page the system does not mark as downloaded", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://file/Users/mac-user/Work/page.html",
        {
          hostPaths: path.posix,
          isDownloaded: allowed,
          isRefused: allowed,
          placeOf: aFile,
        },
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hostPath": "/Users/mac-user/Work/page.html",
          "type": "openFile",
        },
      ]
    `);
  });

  it("opens a Windows page by its drive letter", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://file/C:/Users/windows-user/a.html",
        {
          hostPaths: windowsPaths,
          isDownloaded: allowed,
          isRefused: allowed,
          placeOf: aFile,
        },
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hostPath": "C:\\Users\\windows-user\\a.html",
          "type": "openFile",
        },
      ]
    `);
  });

  it("shows a downloaded page selected in its folder rather than opening it", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://file/Users/mac-user/Downloads/page.html",
        {
          hostPaths: path.posix,
          isDownloaded: marked,
          isRefused: allowed,
          placeOf: aFile,
        },
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "href": "/files?path=&root=%2FUsers%2Fmac-user%2FDownloads&select=page.html",
          "type": "openScreen",
        },
      ]
    `);
  });

  it("opens a Windows path by its drive letter", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://file/C:/Users/windows-user/report.pdf",
        { hostPaths: windowsPaths, isRefused: allowed, placeOf: aFile },
      ),
    ).toEqual([
      {
        hostPath: "C:\\Users\\windows-user\\report.pdf",
        type: "openFile",
      },
    ]);
  });

  it.each([
    "instrument://file/home/linux-user/e2e/stats.py",
    "instrument://file//home/linux-user/e2e/stats.py",
  ])("opens a Linux home path from %s", async (url) => {
    expect(
      await asksOfOutsideLink(url, {
        hostPaths: path.posix,
        isRefused: allowed,
        placeOf: aFile,
      }),
    ).toEqual([
      { hostPath: "/home/linux-user/e2e/stats.py", type: "openFile" },
    ]);
  });

  // The address itself takes a step up, encoded or not, before anything
  // reads it, so the path judged is the one it leads to.
  it.each([
    "instrument://file/Users/mac-user/Notes/../.ssh/id_ed25519",
    "instrument://file/Users/mac-user/Notes/%2E%2E/.ssh/id_ed25519",
  ])("judges %s where it leads", async (url) => {
    const judged: string[] = [];
    await asksOfOutsideLink(url, {
      hostPaths: path.posix,
      isRefused: (hostPath) => {
        judged.push(hostPath);
        return Promise.resolve(true);
      },
    });
    expect(judged).toEqual(["/Users/mac-user/.ssh/id_ed25519"]);
  });

  it.each([
    [
      "a network share",
      "instrument://file/%5C%5Cserver%5Cshare%5Cx.txt",
      windowsPaths,
    ],
    [
      "a share by slashes",
      "instrument://file/C:/x//server/share",
      windowsPaths,
    ],
    [
      "a long-path prefix",
      "instrument://file/%5C%5C%3F%5CUNC%5Cserver%5Cx",
      windowsPaths,
    ],
    ["a relative path", "instrument://file/C:x.txt", windowsPaths],
    [
      "a record",
      "instrument://file/Users/mac-user/Work/.instrument/chats/a/b.jsonl",
      path.posix,
    ],
  ])("opens nothing for %s", async (_case, url, hostPaths) => {
    expect(
      await asksOfOutsideLink(url, { hostPaths, isRefused: allowed }),
    ).toEqual([]);
  });

  // A file or folder that is not there opens a tab at it, which says it
  // can't find it, as a tab whose file went missing does: a folder's when
  // the link writes it as one. A file's tab is marked as a link's, so a page
  // that lands there is drawn only once it is found unmarked.
  it.each([
    ["a file", ["Gone", "notes.md"], "", false],
    ["a page", ["Notes", "pricing.html"], "", false],
    ["a page whose folder is gone too", ["Gone", "pricing.html"], "", false],
    ["a folder written with a slash", ["Gone", "Specs"], "/", true],
    ["a name with no extension", ["Gone", "Specs"], "", true],
  ])(
    "opens a tab at %s that is not there",
    async (_case, parts, end, isFolder) => {
      const hostPath = path.join(folder, ...parts);
      expect(
        await asksOfOutsideLink(`${linkTo(hostPath)}${end}`, {
          isDownloaded: allowed,
          isRefused: allowed,
        }),
      ).toEqual([
        {
          href: isFolder
            ? folderHref(hostPath)
            : fileHref(hostPath, { fromLink: true }),
          type: "openScreen",
        },
      ]);
    },
  );

  it("opens nothing in a place the app refuses", async () => {
    expect(
      await asksOfOutsideLink("instrument://file/Users/mac-user/a.md", {
        hostPaths: path.posix,
        isRefused: () => Promise.resolve(true),
      }),
    ).toEqual([]);
  });

  it("reads a page's mark only once the app shows its place", async () => {
    const read: string[] = [];
    const isDownloaded = (hostPath: string) => {
      read.push(hostPath);
      return Promise.resolve(false);
    };
    await asksOfOutsideLink("instrument://file/Users/mac-user/a.html", {
      hostPaths: path.posix,
      isDownloaded,
      isRefused: marked,
    });
    await asksOfOutsideLink("instrument://file/Users/mac-user/b.html", {
      hostPaths: path.posix,
      isDownloaded,
      isRefused: allowed,
      placeOf: aFile,
    });
    expect(read).toEqual(["/Users/mac-user/b.html"]);
  });
});

// A link written `~/…` is read on two of the person's computers whose user
// names differ but whose folders under home agree, so `~` is read as this
// one's home before anything judges the path.
describe("a path from home", () => {
  const home = "/Users/mac-user";

  it.each([
    [
      "instrument://file/~/wireframes/x.html",
      "/Users/mac-user/wireframes/x.html",
    ],
    [
      "instrument://files?path=~%2Fwireframes%2Fx.html",
      "/Users/mac-user/wireframes/x.html",
    ],
    ["instrument://file/~", "/Users/mac-user"],
    ["instrument://files?path=~", "/Users/mac-user"],
    // `open` is the website's word, which an agent guesses for `files`.
    [
      "instrument://open?path=/Users/mac-user/wireframes/x.html",
      "/Users/mac-user/wireframes/x.html",
    ],
    [
      "instrument://open?path=~%2Fwireframes%2Fx.html",
      "/Users/mac-user/wireframes/x.html",
    ],
  ])("reads %s from the person's home folder", async (url, hostPath) => {
    expect(
      await asksOfOutsideLink(url, {
        home,
        hostPaths: path.posix,
        isDownloaded: allowed,
        isRefused: allowed,
        placeOf: aFile,
      }),
    ).toEqual([{ hostPath, type: "openFile" }]);
  });

  it("reads a Windows home folder the way the link spells a path", async () => {
    expect(
      await asksOfOutsideLink("instrument://file/~/Work/report.pdf", {
        home: "C:\\Users\\windows-user",
        hostPaths: windowsPaths,
        isRefused: allowed,
        placeOf: aFile,
      }),
    ).toEqual([
      {
        hostPath: "C:\\Users\\windows-user\\Work\\report.pdf",
        type: "openFile",
      },
    ]);
  });

  it("leaves another user's home as written", async () => {
    const judged: string[] = [];
    expect(
      await asksOfOutsideLink(
        "instrument://files?path=~mac-user%2Fa.md&path=%2F~mac-user%2Fa.md",
        {
          home,
          hostPaths: path.posix,
          isRefused: (hostPath) => {
            judged.push(hostPath);
            return Promise.resolve(false);
          },
          placeOf: aFile,
        },
      ),
    ).toEqual([{ hostPath: "/~mac-user/a.md", type: "openFile" }]);
    expect(judged).toEqual(["/~mac-user/a.md"]);
  });

  it("judges the path home leads to: refused, marked, missing, and shown", async () => {
    const judged: string[] = [];
    const noting = (hostPath: string) => {
      judged.push(hostPath);
      return Promise.resolve(false);
    };
    expect(
      await asksOfOutsideLink("instrument://file/~/Notes/gone.md", {
        home: folder,
        isDownloaded: noting,
        isRefused: noting,
      }),
    ).toEqual([
      {
        href: fileHref(path.join(folder, "Notes", "gone.md"), {
          fromLink: true,
        }),
        type: "openScreen",
      },
    ]);
    expect(
      await asksOfOutsideLink("instrument://file/~/plan.md", {
        home: folder,
        isDownloaded: noting,
        isRefused: noting,
      }),
    ).toEqual([{ hostPath: path.join(folder, "plan.md"), type: "openFile" }]);
    expect(judged).toEqual([
      path.join(folder, "Notes", "gone.md"),
      path.join(folder, "plan.md"),
    ]);
    expect(
      await asksOfOutsideLink("instrument://file/~/Downloads/page.html", {
        home,
        hostPaths: path.posix,
        isDownloaded: marked,
        isRefused: allowed,
        placeOf: aFile,
      }),
    ).toEqual([
      {
        href: "/files?path=&root=%2FUsers%2Fmac-user%2FDownloads&select=page.html",
        type: "openScreen",
      },
    ]);
    expect(
      await asksOfOutsideLink("instrument://file/~/.ssh/id_ed25519", {
        home,
        hostPaths: path.posix,
        isRefused: (hostPath) => Promise.resolve(hostPath.includes("/.ssh")),
      }),
    ).toEqual([]);
  });

  it("names the tab showing the file by the path home leads to", async () => {
    const asked = await asksOfOutsideLink("instrument://file/~/a.pdf", {
      home,
      hostPaths: path.posix,
      isDownloaded: allowed,
      isRefused: allowed,
      placeOf: aFile,
    });
    expect(asked.map(tabHrefOfAsk)).toEqual([
      "/files?file=%2FUsers%2Fmac-user%2Fa.pdf&path=&root=~",
    ]);
  });

  it("opens once a file named from home and by its whole path", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://files?path=~%2FWork%2Fplan.md&path=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=~%2FWork",
        {
          home,
          hostPaths: path.posix,
          isDownloaded: allowed,
          isRefused: allowed,
          placeOf: (hostPath): Promise<"folder" | "other"> =>
            Promise.resolve(hostPath.endsWith("/Work") ? "folder" : "other"),
        },
      ),
    ).toEqual([
      { hostPath: "/Users/mac-user/Work/plan.md", type: "openFile" },
      {
        href: "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
        type: "openScreen",
      },
    ]);
  });
});

describe("asksOfOutsideLink with several files", () => {
  // Written by the website as `encodeURIComponent` writes each path.
  const filesLink = (...paths: string[]) =>
    `instrument://files?${paths.map((each) => `path=${encodeURIComponent(each)}`).join("&")}`;

  /** Made-up paths: `Work` and `Downloads` folders, `gone.md` not there, `.ssh` refused, `Downloads` marked. */
  const checks = {
    hostPaths: path.posix,
    isDownloaded: (hostPath: string) =>
      Promise.resolve(hostPath.includes("/Downloads/")),
    isRefused: (hostPath: string) =>
      Promise.resolve(hostPath.includes("/.ssh")),
    placeOf: (hostPath: string): Promise<"folder" | "missing" | "other"> =>
      Promise.resolve(
        hostPath.endsWith("/Work") || hostPath.endsWith("/Downloads")
          ? "folder"
          : hostPath.endsWith("/gone.md")
            ? "missing"
            : "other",
      ),
  };

  it("asks for each path as a link to it alone would, in the order written", async () => {
    expect(
      await asksOfOutsideLink(
        filesLink(
          "/Users/mac-user/Work/plan.md",
          "/Users/mac-user/.ssh/id_ed25519",
          "/Users/mac-user/Downloads/page.html",
          "/Users/mac-user/Work/gone.md",
          "/Users/mac-user/Work",
          "/Users/mac-user/Work/page.html",
          "Work/relative.md",
          "/Users/mac-user/Work/../.ssh/id_ed25519",
          "//server/share/a.md",
        ),
        checks,
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hostPath": "/Users/mac-user/Work/plan.md",
          "type": "openFile",
        },
        {
          "href": "/files?path=&root=%2FUsers%2Fmac-user%2FDownloads&select=page.html",
          "type": "openScreen",
        },
        {
          "href": "/files?file=%2FUsers%2Fmac-user%2FWork%2Fgone.md&path=&root=~&fromLink=true",
          "type": "openScreen",
        },
        {
          "href": "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
          "type": "openScreen",
        },
        {
          "hostPath": "/Users/mac-user/Work/page.html",
          "type": "openFile",
        },
      ]
    `);
  });

  it("asks once for a path written twice, or two ways", async () => {
    expect(
      await asksOfOutsideLink(
        filesLink(
          "/Users/mac-user/Work/plan.md",
          "/Users/mac-user/Work",
          "/Users/mac-user/Work/plan.md",
          "/Users/mac-user/Work/",
          "/Users/mac-user/Work/gone.md",
          "/Users/mac-user/Work/gone.md",
        ),
        checks,
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hostPath": "/Users/mac-user/Work/plan.md",
          "type": "openFile",
        },
        {
          "href": "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
          "type": "openScreen",
        },
        {
          "href": "/files?file=%2FUsers%2Fmac-user%2FWork%2Fgone.md&path=&root=~&fromLink=true",
          "type": "openScreen",
        },
      ]
    `);
  });

  it("reads Windows paths by their drive letter", async () => {
    expect(
      await asksOfOutsideLink(
        filesLink(
          "C:/Users/windows-user/Work/report.pdf",
          "C:/Users/windows-user/Work",
          "/Users/windows-user/no-drive.pdf",
          "C:\\Users\\windows-user\\backslashed.pdf",
        ),
        {
          hostPaths: windowsPaths,
          isRefused: allowed,
          placeOf: (hostPath): Promise<"folder" | "other"> =>
            Promise.resolve(hostPath.endsWith("Work") ? "folder" : "other"),
        },
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hostPath": "C:\\Users\\windows-user\\Work\\report.pdf",
          "type": "openFile",
        },
        {
          "href": "/files?path=&root=C%3A%5CUsers%5Cwindows-user%5CWork",
          "type": "openScreen",
        },
      ]
    `);
  });

  it("opens the first twenty and says how many more it left", async () => {
    const asked = await asksOfOutsideLink(
      filesLink(
        ...Array.from(
          { length: 23 },
          (_, at) => `/Users/mac-user/Work/${at.toString()}.md`,
        ),
      ),
      checks,
    );
    expect(asked.filter((ask) => ask.type === "openFile")).toHaveLength(20);
    expect(asked.at(19)).toEqual({
      hostPath: "/Users/mac-user/Work/19.md",
      type: "openFile",
    });
    expect(asked.at(-1)).toEqual({ count: 3, type: "notOpened" });
  });
});

// A hosted page is kept as a copy in Downloads and opened from there, where
// a page reaches only itself; one the host does not hand over is said.
describe("a place in a page", () => {
  /** Made-up paths: `Work` a folder, `gone.html` not there, `.ssh` refused, `Downloads` marked. */
  const checks = {
    hostPaths: path.posix,
    isDownloaded: (hostPath: string) =>
      Promise.resolve(hostPath.includes("/Downloads/")),
    isRefused: (hostPath: string) =>
      Promise.resolve(hostPath.includes("/.ssh")),
    placeOf: (hostPath: string): Promise<"folder" | "missing" | "other"> =>
      Promise.resolve(
        hostPath.endsWith("/Work")
          ? "folder"
          : hostPath.endsWith("/gone.html")
            ? "missing"
            : "other",
      ),
  };

  it("opens the page's own tab at the place the address names", async () => {
    const asks = await asksOfOutsideLink(
      "instrument://file/Users/mac-user/Work/x.html?frame=2#notes",
      checks,
    );
    expect(asks).toEqual([
      {
        hostPath: "/Users/mac-user/Work/x.html",
        place: "?frame=2#notes",
        type: "openFile",
      },
    ]);
    expect(asks.map(tabHrefOfAsk)).toEqual([
      fileHref("/Users/mac-user/Work/x.html", { place: "?frame=2#notes" }),
    ]);
    expect(asks.map(tabHrefOfAsk)[0]).toContain("&place=%3Fframe%3D2%23notes");
  });

  it.each([
    ["a refused place", "/Users/mac-user/.ssh/x.html", []],
    [
      "a downloaded page, shown in its folder",
      "/Users/mac-user/Downloads/x.html",
      [
        {
          href: folderHref("/Users/mac-user/Downloads", { select: "x.html" }),
          type: "openScreen",
        },
      ],
    ],
    [
      "a folder",
      "/Users/mac-user/Work",
      [{ href: folderHref("/Users/mac-user/Work"), type: "openScreen" }],
    ],
    [
      "a page not there yet, drawn at the place once found unmarked",
      "/Users/mac-user/Work/gone.html",
      [
        {
          href: fileHref("/Users/mac-user/Work/gone.html", {
            fromLink: true,
            place: "?frame=2",
          }),
          type: "openScreen",
        },
      ],
    ],
  ])("goes through every check a path does: %s", async (_case, at, asks) => {
    expect(
      await asksOfOutsideLink(`instrument://file${at}?frame=2`, checks),
    ).toEqual(asks);
  });

  it("opens nothing on Windows for a path with no drive letter", async () => {
    expect(
      await asksOfOutsideLink(
        "instrument://file/Users/windows-user/x.html?frame=2",
        { ...checks, hostPaths: windowsPaths },
      ),
    ).toEqual([]);
  });

  it("leaves the place out of the tab of a file that is no page", async () => {
    const asks = await asksOfOutsideLink(
      "instrument://file/Users/mac-user/Work/plan.md?frame=2",
      checks,
    );
    expect(asks.map(tabHrefOfAsk)).toEqual([
      fileHref("/Users/mac-user/Work/plan.md"),
    ]);
  });

  it("carries the place of a tab a files link puts on a side, and reads a plain path as written", async () => {
    expect(
      await asksOfOutsideLink(
        `instrument://files?right=${encodeURIComponent("instrument://file/Users/mac-user/Work/x.html?frame=2")}&path=${encodeURIComponent("/Users/mac-user/Work/y.html?frame=2")}`,
        checks,
      ),
    ).toEqual([
      {
        hrefs: [fileHref("/Users/mac-user/Work/y.html?frame=2")],
        right: [fileHref("/Users/mac-user/Work/x.html", { place: "?frame=2" })],
        type: "openGroup",
      },
    ]);
  });
});

describe("a page link", () => {
  const body = new TextEncoder().encode("<title>Weekly</title>");
  const handed = () => Promise.resolve({ body });
  const refused = () => Promise.resolve({ failed: "answered 404" });
  const kept = (id: string) =>
    Promise.resolve(`/Users/mac-user/Downloads/${id}.html`);

  it("opens the copy kept of the page", async () => {
    const fetched: string[] = [];
    const keptAs: [string, Uint8Array][] = [];
    expect(
      await asksOfOutsideLink("instrument://page/weekly/abcdefghijklmnop", {
        fetchPage: (id) => {
          fetched.push(id);
          return handed();
        },
        keepPage: (id, bytes) => {
          keptAs.push([id, bytes]);
          return kept(id);
        },
      }),
    ).toEqual([
      { hostPath: "/Users/mac-user/Downloads/weekly.html", type: "openFile" },
    ]);
    expect(fetched).toEqual(["weekly"]);
    expect(keptAs).toEqual([["weekly", body]]);
  });

  it("fetches the page under the link token the link names", async () => {
    const tokens: string[] = [];
    await asksOfOutsideLink("instrument://page/weekly/abcdefghijklmnop", {
      fetchPage: (_id, options) => {
        tokens.push(options.token);
        return handed();
      },
      keepPage: kept,
    });
    expect(tokens).toEqual(["abcdefghijklmnop"]);
  });

  it("says the host did not answer, keeping nothing", async () => {
    let keeps = 0;
    expect(
      await asksOfOutsideLink("instrument://page/weekly/abcdefghijklmnop", {
        fetchPage: refused,
        keepPage: (id) => {
          keeps += 1;
          return kept(id);
        },
      }),
    ).toEqual([
      {
        host: "weekly.instrument.page",
        type: "pageNotOpened",
        why: "noAnswer",
      },
    ]);
    expect(keeps).toBe(0);
  });

  it("says when no copy could be kept", async () => {
    expect(
      await asksOfOutsideLink("instrument://page/weekly/abcdefghijklmnop", {
        fetchPage: handed,
        keepPage: () => Promise.reject(new Error("EACCES")),
      }),
    ).toEqual([
      { host: "weekly.instrument.page", type: "pageNotOpened", why: "notKept" },
    ]);
  });

  it("passes the gate once and asks the window to open the file", async () => {
    const gated: string[] = [];
    const asked: unknown[] = [];
    const logged: string[] = [];
    await openOutsideLink("instrument://page/weekly/abcdefghijklmnop", {
      ask: (asks) => asked.push(asks),
      comeForward: () => undefined,
      checks: { fetchPage: handed, keepPage: kept },
      gate: (each) => {
        gated.push(each);
        return true;
      },
      log: (line) => logged.push(line),
      waiting: () => 0,
    });
    expect(gated).toEqual(["instrument://page/weekly/abcdefghijklmnop"]);
    expect(logged).toEqual(["A page link asks the window to openFile"]);
    expect(asked).toEqual([
      [{ hostPath: "/Users/mac-user/Downloads/weekly.html", type: "openFile" }],
    ]);
  });
});

describe("openOutsideLink", () => {
  const open = async (
    url: string,
    {
      checks,
      gate = () => true,
      waiting = 0,
    }: {
      checks?: Parameters<typeof openOutsideLink>[1]["checks"];
      gate?: (url: string) => boolean;
      waiting?: number;
    } = {},
  ) => {
    const asked: unknown[] = [];
    const logged: string[] = [];
    await openOutsideLink(url, {
      ask: (ask) => asked.push(ask),
      comeForward: () => undefined,
      checks,
      gate,
      log: (line) => logged.push(line),
      waiting: () => waiting,
    });
    return { asked, logged };
  };

  it("asks for everything a link to several files names at once, past the gate once", async () => {
    const gated: string[] = [];
    const calls: unknown[] = [];
    const logged: string[] = [];
    const url =
      "instrument://files?path=%2Fhome%2Flinux-user%2Fa.md&path=%2Fhome%2Flinux-user%2Fb.md";
    await openOutsideLink(url, {
      ask: (asks) => calls.push(asks),
      comeForward: () => undefined,
      checks: { hostPaths: path.posix, isRefused: allowed, placeOf: aFile },
      gate: (each) => {
        gated.push(each);
        return true;
      },
      log: (line) => logged.push(line),
      waiting: () => 0,
    });
    expect(gated).toEqual([url]);
    expect(logged).toEqual([
      "A files link asks the window to openFile, openFile",
    ]);
    expect(calls).toMatchInlineSnapshot(`
      [
        [
          {
            "hostPath": "/home/linux-user/a.md",
            "type": "openFile",
          },
          {
            "hostPath": "/home/linux-user/b.md",
            "type": "openFile",
          },
        ],
      ]
    `);
  });

  it("asks the window to say a link did not open when reading it fails", async () => {
    const failures: unknown[] = [];
    const asked: unknown[] = [];
    const logged: string[] = [];
    await openOutsideLink(
      "instrument://files?path=%2Fhome%2Flinux-user%2Fa.md&cwd=%2Fhome%2Flinux-user",
      {
        ask: (asks) => asked.push(asks),
        checks: {
          hostPaths: path.posix,
          isRefused: allowed,
          placeOf: aFile,
          projects: () => Promise.reject(new Error("not started")),
        },
        comeForward: () => undefined,
        failed: (error) => failures.push(error),
        gate: () => true,
        log: (line) => logged.push(line),
        waiting: () => 0,
      },
    );
    expect(failures).toEqual([new Error("not started")]);
    expect(asked).toEqual([
      [
        {
          shape: "instrument://files?…",
          type: "linkNotOpened",
          unknownNoun: false,
        },
      ],
    ]);
    expect(logged[0]).toBe("A files link failed to read");
  });

  it("says what each link came to, by its noun alone", async () => {
    expect(await open("instrument://new?text=private%20words"))
      .toMatchInlineSnapshot(`
        {
          "asked": [
            [
              {
                "type": "newChat",
                "words": "private words",
              },
            ],
          ],
          "logged": [
            "A new link asks the window to newChat",
          ],
        }
      `);
    expect(
      await open("instrument://file/home/linux-user/.ssh/id_ed25519", {
        checks: {
          hostPaths: path.posix,
          isRefused: () => Promise.resolve(true),
        },
      }),
    ).toMatchInlineSnapshot(`
      {
        "asked": [],
        "logged": [
          "A file link opens nothing: it names a path that is not plainly this computer's or that the app refuses",
        ],
      }
    `);
    expect(await open("instrument://new?text=again", { gate: () => false }))
      .toMatchInlineSnapshot(`
      {
        "asked": [],
        "logged": [
          "Let a new link go: the same link again, or too many this minute",
        ],
      }
    `);
    expect(
      await open("instrument://file/home/linux-user/a.md", { waiting: 10 }),
    ).toMatchInlineSnapshot(`
      {
        "asked": [],
        "logged": [
          "Let a file link go: 10 asks already wait for the window",
        ],
      }
    `);
  });

  // A link this build cannot read may be one a newer build writes, so the
  // window says so and offers an update, in words that carry nothing of the
  // link: a site can send one with no click at all. Its text goes to the log
  // alone, where it can be looked at.
  describe("with a link the app does not know", () => {
    // Only a noun no reading here takes may be one a later build added.
    it.each([
      ["a noun it has no screen for", "instrument://recipe/abc", true],
      ["a guessed noun with a path", "instrument://view?path=%2Fa.md", true],
      ["a noun with no name", "instrument://chat", false],
      ["a name with a second segment", "instrument://chat/abc/def", false],
      [
        "a page id that is no host label",
        "instrument://page/Weekly_Report",
        false,
      ],
      ["a page with a query", "instrument://page/weekly?from=mail", false],
      [
        "a files link naming only a tab group",
        "instrument://files?path=instrument%3A%2F%2Fgroup%2Fg_1",
        false,
      ],
      ["an open link with no path", "instrument://open", false],
      [
        "an address that is not the app's scheme",
        "https://example.com/open",
        false,
      ],
      ["something that is no address", "not a link", false],
    ])("says so for %s", async (_, url, unknownNoun) => {
      expect((await open(url)).asked).toEqual([
        [{ shape: linkShapeOf(url), type: "linkNotOpened", unknownNoun }],
      ]);
    });

    it("keeps the link in the log, and only its first 200 characters", async () => {
      const long = `instrument://recipe/${"a".repeat(300)}`;
      const { logged } = await open(long);
      expect(logged).toEqual([
        `A link the app does not know asks the window to say so: ${long.slice(0, 200)}`,
      ]);
    });

    it("keeps the first characters of a link leading with a noun it does not know", async () => {
      expect((await open("instrument://whatever/thing")).logged).toEqual([
        "A link the app does not know asks the window to say so: instrument://whatever/thing",
      ]);
    });

    // A noun the app knows in a shape it refuses still carries the person's
    // words or a path, and so does a link with no noun.
    it.each([
      [
        "a new link with too many words",
        `instrument://new?text=${"private%20words%20".repeat(200)}`,
        "A new link in a shape the app does not read (instrument://new?…) asks the window to say so",
      ],
      [
        "a files link with a path after its noun",
        "instrument://files/Users/mac-user/Taxes?path=%2FUsers%2Fmac-user%2FTaxes%2F2025.pdf",
        "A files link in a shape the app does not read (instrument://files/…?…) asks the window to say so",
      ],
      [
        "a new link with a port after its noun",
        `instrument://new:80?text=${"private%20words%20".repeat(200)}`,
        "A new:80 link in a shape the app does not read (instrument://new:80?…) asks the window to say so",
      ],
      [
        "a link with no noun and a path",
        "instrument:///Users/mac-user/Taxes/2025.pdf",
        "A bare link in a shape the app does not read (instrument:///…) asks the window to say so",
      ],
    ])("keeps nothing of %s but its noun", async (_, url, line) => {
      const { asked, logged } = await open(url);
      expect(asked).toEqual([
        [
          {
            shape: linkShapeOf(url),
            type: "linkNotOpened",
            unknownNoun: false,
          },
        ],
      ]);
      expect(JSON.stringify(asked)).not.toMatch(/private|Taxes/);
      expect(logged).toEqual([line]);
    });

    it.each(["instrument://", "instrument:///", "instrument:"])(
      "brings the window forward for %s and asks nothing of it",
      async (url) => {
        const asked: unknown[] = [];
        const logged: string[] = [];
        let cameForward = 0;
        await openOutsideLink(url, {
          ask: (ask) => asked.push(ask),
          comeForward: () => {
            cameForward += 1;
          },
          gate: () => true,
          log: (line) => logged.push(line),
          waiting: () => 0,
        });
        expect({ asked, cameForward, logged }).toEqual({
          asked: [],
          cameForward: 1,
          logged: ["A bare link brings the window forward"],
        });
      },
    );

    it("counts against the gate like any other link, and is let go silently when the gate says so", async () => {
      const gated: string[] = [];
      const { asked, logged } = await open("instrument://recipe/abc", {
        gate: (each) => {
          gated.push(each);
          return false;
        },
      });
      expect(gated).toEqual(["instrument://recipe/abc"]);
      expect(asked).toEqual([]);
      expect(logged).toEqual([
        "Let a recipe link go: the same link again, or too many this minute",
      ]);
    });

    it("is let go while ten asks wait, before the link is read", async () => {
      const { asked, logged } = await open("https://example.com/open", {
        waiting: 10,
      });
      expect(asked).toEqual([]);
      expect(logged).toEqual([
        "Let a example.com link go: 10 asks already wait for the window",
      ]);
    });
  });
});

describe("createLinkGate", () => {
  it("lets the same link again through only after a moment", () => {
    let now = 0;
    const gate = createLinkGate({ now: () => now });
    expect(gate("instrument://chat/a")).toBe(true);
    now = 1000;
    expect(gate("instrument://chat/a")).toBe(false);
    expect(gate("instrument://chat/b")).toBe(true);
    now = 4000;
    expect(gate("instrument://chat/a")).toBe(true);
  });

  it("lets a few a minute through", () => {
    let now = 0;
    const gate = createLinkGate({ now: () => now });
    const through = Array.from({ length: 12 }, (_, at) =>
      gate(`instrument://chat/${at}`),
    );
    expect(through.filter(Boolean)).toHaveLength(10);
    now = 60_000;
    expect(gate("instrument://chat/later")).toBe(true);
  });
});

// What a link from outside opens: several files, folders and pages as one
// new tab group, a tab each in the order written, the first up; one alone as
// a screen, which comes up where a tab shows it; a chat on its own where it
// is open, and in the group where the link names it among its tabs.
describe("what a link opens", () => {
  const opens = async (url: string) =>
    outsideOpensOf(
      await asksOfOutsideLink(url, {
        home: "/Users/mac-user",
        hostPaths: path.posix,
        isDownloaded: allowed,
        isRefused: allowed,
        placeOf: (hostPath) =>
          Promise.resolve(
            hostPath.endsWith("/gone.md") || hostPath.includes("/Gone")
              ? "missing"
              : /\/(?:Work|Notes)$/.test(hostPath)
                ? "folder"
                : "other",
          ),
      }),
    );

  it("opens one file as a screen of its own", async () => {
    expect(await opens("instrument://file/Users/mac-user/Work/plan.md"))
      .toMatchInlineSnapshot(`
        [
          {
            "href": "/files?file=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=&root=~",
            "type": "openScreen",
          },
        ]
      `);
  });

  it("opens several files as one group, in the order written", async () => {
    expect(
      await opens(
        "instrument://files?path=%2FUsers%2Fmac-user%2Fb.pdf&path=~%2Fa.md&path=%2FUsers%2Fmac-user%2Fc.png",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "/files?file=%2FUsers%2Fmac-user%2Fb.pdf&path=&root=~",
            "/files?file=%2FUsers%2Fmac-user%2Fa.md&path=&root=~",
            "/files?file=%2FUsers%2Fmac-user%2Fc.png&path=&root=~",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("opens a folder as a screen of its own, in Files", async () => {
    expect(await opens("instrument://file/Users/mac-user/Work"))
      .toMatchInlineSnapshot(`
        [
          {
            "href": "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
            "type": "openScreen",
          },
        ]
      `);
  });

  it("opens files and folders together in one group", async () => {
    expect(
      await opens(
        "instrument://files?path=~%2FWork&path=~%2FWork%2Fplan.md&path=~%2FNotes",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
            "/files?file=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=&root=~",
            "/files?path=&root=%2FUsers%2Fmac-user%2FNotes",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("opens a tab at a missing file in the group, where it was written", async () => {
    expect(
      await opens(
        "instrument://files?path=~%2Fa.md&path=~%2FWork%2Fgone.md&path=~%2FWork",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "/files?file=%2FUsers%2Fmac-user%2Fa.md&path=&root=~",
            "/files?file=%2FUsers%2Fmac-user%2FWork%2Fgone.md&path=&root=~&fromLink=true",
            "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  // The link the open-in-instrument skill writes, to a folder on the
  // computer it was written on, clicked on one where it is not.
  it("opens a missing folder a group's link names as a tab of the group", async () => {
    expect(
      await opens("instrument://files?path=~%2FGone%2FSpecs%2F&group=Specs"),
    ).toMatchInlineSnapshot(`
      [
        {
          "group": "Specs",
          "hrefs": [
            "/files?path=&root=%2FUsers%2Fmac-user%2FGone%2FSpecs",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("reads an open link's group as a files link's", async () => {
    expect(
      await opens("instrument://open?path=~%2FGone%2FSpecs%2F&group=Specs"),
    ).toEqual(
      await opens("instrument://files?path=~%2FGone%2FSpecs%2F&group=Specs"),
    );
  });

  it("brings a chat forward, in no group", async () => {
    expect(await opens("instrument://chat/ses_01J9")).toMatchInlineSnapshot(`
      [
        {
          "href": "/chats/ses_01J9",
          "type": "openScreen",
        },
      ]
    `);
  });

  // One thing alone is looked for in the windows' tabs (`tabHrefOfAsk`);
  // several are a new group, which no tab already open is looked for.
  it.each([
    [
      "one file is looked for",
      "instrument://file/Users/mac-user/Work/plan.md",
      ["/files?file=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=&root=~"],
    ],
    [
      "one folder is looked for",
      "instrument://file/Users/mac-user/Work",
      ["/files?path=&root=%2FUsers%2Fmac-user%2FWork"],
    ],
    [
      "several files never are",
      "instrument://files?path=~%2Fa.md&path=~%2Fb.md",
      [undefined],
    ],
  ])("%s", async (_label, url, expected) => {
    expect((await opens(url)).map(tabHrefOfAsk)).toEqual(expected);
  });

  it("puts each tab on the side the link named, web pages and screens with files", async () => {
    expect(
      await opens(
        "instrument://files?group=Pricing%20check&left=~%2FWork&right=https%3A%2F%2Fwww.zendesk.com%2Fpricing&right=instrument%3A%2F%2Fchat%2Fses_01J9&left=~%2FWork%2Fplan.md&right=~%2FGone%2Fq4.xlsx",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "group": "Pricing check",
          "hrefs": [],
          "left": [
            "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
            "/files?file=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=&root=~",
          ],
          "right": [
            "https://www.zendesk.com/pricing",
            "/chats/ses_01J9",
            "/files?file=%2FUsers%2Fmac-user%2FGone%2Fq4.xlsx&path=&root=~&fromLink=true",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("keeps web pages and screens on one side where the link names none", async () => {
    expect(
      await opens(
        "instrument://files?path=~%2FWork%2Fplan.md&path=https%3A%2F%2Fexample.com&path=instrument%3A%2F%2Fapp%2Fgithub",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "/files?file=%2FUsers%2Fmac-user%2FWork%2Fplan.md&path=&root=~",
            "https://example.com/",
            "/apps/github",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("keeps the right side named where the link names no other", async () => {
    expect(
      await opens(
        "instrument://files?right=https%3A%2F%2Fa.com&right=https%3A%2F%2Fb.com",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [],
          "right": [
            "https://a.com/",
            "https://b.com/",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("opens one web page as a group of its own, never as a screen", async () => {
    expect(await opens("instrument://files?path=https%3A%2F%2Fexample.com"))
      .toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "https://example.com/",
          ],
          "type": "openGroup",
        },
      ]
    `);
  });

  it("brings up a chat named alone where it is open", async () => {
    expect(
      await opens(
        "instrument://files?right=instrument%3A%2F%2Fchat%2Fses_01J9",
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "href": "/chats/ses_01J9",
          "type": "openScreen",
        },
      ]
    `);
  });
});

// Links are read at once, and each opens only after every link that came
// before it, however long either took to read.
// A link names the project its group is in by name or id, or by the folder
// the agent that wrote it worked in: the project with a folder, primary or
// other, holding it, the closest of several.
describe("the project a link's group is in", () => {
  const created = new Date(0);
  const projects = () =>
    Promise.resolve([
      {
        created,
        folder: "/Users/mac-user/code/instrument",
        folders: [
          { path: "/Users/mac-user/code/instrument" },
          { path: "/Users/mac-user/visual-answers" },
        ],
        id: "prj_instrument",
        name: "Instrument",
      },
      {
        created,
        folder: "/Users/mac-user/code/instrument/skills/sites",
        id: "prj_sites",
        name: "Site guides",
      },
      { created, folder: "/Users/mac-user", id: "prj_home", name: "Home" },
      {
        created,
        folder: "/Users/mac-user/old",
        id: "prj_old",
        name: "Old",
        retired: true,
      },
    ]);
  const projectOf = async (query: string) =>
    outsideOpensOf(
      await asksOfOutsideLink(
        `instrument://files?path=~%2Fvisual-answers%2Fa.html&group=Work&${query}`,
        {
          home: "/Users/mac-user",
          hostPaths: path.posix,
          isDownloaded: allowed,
          isRefused: allowed,
          placeOf: aFile,
          projects,
        },
      ),
    ).flatMap((ask) => (ask.type === "openGroup" ? [ask.project] : []))[0];

  it.each([
    ["a folder of a project", "cwd=~%2Fcode%2Finstrument", "prj_instrument"],
    [
      "a folder inside one",
      "cwd=~%2Fcode%2Finstrument%2Fapps",
      "prj_instrument",
    ],
    [
      "an other folder",
      "cwd=%2FUsers%2Fmac-user%2Fvisual-answers",
      "prj_instrument",
    ],
    [
      "the closest of two",
      "cwd=~%2Fcode%2Finstrument%2Fskills%2Fsites%2Famazon",
      "prj_sites",
    ],
    ["a name beside it", "cwd=~%2Fcode%2Finstrument-old", undefined],
    ["a folder holding home", "cwd=~%2FDesktop", undefined],
    ["a retired project's folder", "cwd=~%2Fold", undefined],
    ["a relative folder", "cwd=code%2Finstrument", undefined],
    [
      "a project by name, whatever its case",
      "project=site%20GUIDES",
      "prj_sites",
    ],
    ["a project by id", "project=prj_sites", "prj_sites"],
    [
      "a named project over the folder",
      "project=Site%20guides&cwd=~%2Fcode%2Finstrument",
      "prj_sites",
    ],
    [
      "the folder past a name nothing has",
      "project=Nope&cwd=~%2Fcode%2Finstrument",
      "prj_instrument",
    ],
  ])("reads %s", async (_, query, expected) => {
    expect(await projectOf(query)).toBe(expected);
  });

  it("files several files with no group under the project", async () => {
    expect(
      outsideOpensOf(
        await asksOfOutsideLink(
          "instrument://files?path=~%2Fa.md&path=~%2Fb.md&cwd=~%2Fcode%2Finstrument",
          {
            home: "/Users/mac-user",
            hostPaths: path.posix,
            isDownloaded: allowed,
            isRefused: allowed,
            placeOf: aFile,
            projects,
          },
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hrefs": [
            "/files?file=%2FUsers%2Fmac-user%2Fa.md&path=&root=~",
            "/files?file=%2FUsers%2Fmac-user%2Fb.md&path=&root=~",
          ],
          "project": "prj_instrument",
          "type": "openGroup",
        },
      ]
    `);
  });
});

describe("arrival order", () => {
  const later = <T>(ms: number, value: T) =>
    new Promise<T>((resolve) => {
      setTimeout(() => {
        resolve(value);
      }, ms);
    });

  it("opens two links in the order they came, the quick one after the slow", async () => {
    const opened: unknown[] = [];
    const inOrder = createArrivalOrder();
    const open = (url: string, ms: number) =>
      openOutsideLink(url, {
        ask: (asks) => opened.push(asks.map(tabHrefOfAsk)),
        comeForward: () => undefined,
        checks: {
          hostPaths: path.posix,
          isRefused: allowed,
          placeOf: () => later(ms, "other" as const),
        },
        gate: () => true,
        inOrder,
        log: () => undefined,
        waiting: () => 0,
      });
    await Promise.all([
      open("instrument://file/Users/mac-user/slow.md", 40),
      open("instrument://file/Users/mac-user/quick.md", 0),
    ]);
    expect(opened).toEqual([
      ["/files?file=%2FUsers%2Fmac-user%2Fslow.md&path=&root=~"],
      ["/files?file=%2FUsers%2Fmac-user%2Fquick.md&path=&root=~"],
    ]);
  });

  it("goes on past a hand-over that failed", async () => {
    const shown: string[] = [];
    const inOrder = createArrivalOrder();
    const failed = inOrder(Promise.reject(new Error("gone")), () => {
      shown.push("failed");
    });
    const next = inOrder(Promise.resolve("next"), (value) => {
      shown.push(value);
    });
    await expect(failed).rejects.toThrow("gone");
    await next;
    expect(shown).toEqual(["next"]);
  });
});

describe("a link where what links open is listed", () => {
  const checks = {
    home: "/Users/mac-user",
    hostPaths: path.posix,
    isDownloaded: allowed,
    isRefused: allowed,
    placeOf: aFile,
  };
  const FILES =
    "instrument://files?path=~/a.md&path=https%3A%2F%2Fexample.com%2F&path=~/b.md&group=Bread";
  const listedLinks = [
    { url: "file:///Users/mac-user/a.md" },
    { url: "https://example.com/" },
    { url: "file:///Users/mac-user/b.md" },
  ];

  it("lists everything it names and opens each of them once", async () => {
    const again = `${FILES}&path=%2FUsers%2Fmac-user%2Fa.md`;
    expect((await readOutsideLink(again, checks)).listed).toEqual({
      asks: [
        {
          hrefs: [
            fileHref("/Users/mac-user/a.md"),
            "https://example.com/",
            fileHref("/Users/mac-user/b.md"),
          ],
          type: "openOutsideLink",
        },
      ],
      links: [...listedLinks, { url: "file:///Users/mac-user/a.md" }],
      topic: "Bread",
    });
  });

  it("opens what a link puts on a side there", async () => {
    const { listed } = await readOutsideLink(`${FILES}&right=~/c.md`, checks);
    expect(listed?.asks).toMatchObject([
      {
        right: [fileHref("/Users/mac-user/c.md")],
        type: "openOutsideLink",
      },
    ]);
  });

  it("opens the group a link that names a chat asks for, and lists it too", async () => {
    const read = await readOutsideLink(
      `${FILES}&path=instrument%3A%2F%2Fchat%2Fses_01J9`,
      checks,
    );
    expect(read.listed?.asks).toEqual(read.asks);
    expect(read.asks).toMatchObject([{ group: "Bread", type: "openGroup" }]);
    expect(read.listed?.links.slice(0, 3)).toEqual(listedLinks);
  });

  it("opens in no project, whichever one the link's folder is in", async () => {
    const { asks, listed } = await readOutsideLink(
      `${FILES}&cwd=~/code/bakery`,
      {
        ...checks,
        projects: () =>
          Promise.resolve([
            {
              created: new Date(0),
              folder: "/Users/mac-user/code/bakery",
              id: "prj_bakery",
              name: "Bakery",
            },
          ]),
      },
    );
    expect(asks).toMatchObject([{ project: "prj_bakery", type: "openGroup" }]);
    expect(listed?.asks[0]).not.toHaveProperty("project");
  });

  it("lists a page marked as downloaded as itself, and opens its folder", async () => {
    const { asks, listed } = await readOutsideLink(
      "instrument://file/Users/mac-user/Downloads/page.html",
      { ...checks, isDownloaded: marked },
    );
    expect(listed?.links).toEqual([
      { url: "file:///Users/mac-user/Downloads/page.html" },
    ]);
    expect(listed?.asks[0]).toMatchObject({
      hrefs: [asks[0]?.type === "openScreen" ? asks[0].href : "none"],
    });
  });

  it("lists nothing for a path the app refuses, or a link to a chat", async () => {
    for (const url of [
      "instrument://files?path=~/a.md",
      "instrument://chat/ses_01J9",
    ]) {
      const { listed } = await readOutsideLink(url, {
        ...checks,
        isRefused: marked,
      });
      expect(listed).toBeUndefined();
    }
  });

  it("opens as listed only while links are listed", async () => {
    const run = async (isListed: boolean) => {
      const added: unknown[] = [];
      const asked: string[] = [];
      await openOutsideLink(FILES, {
        ask: (asks) => {
          asked.push(...asks.map((ask) => ask.type));
        },
        checks,
        comeForward: () => undefined,
        gate: () => true,
        inOrder: createArrivalOrder(),
        list: () =>
          isListed
            ? (links, topic) => {
                added.push({ links, topic });
              }
            : undefined,
        log: () => undefined,
        waiting: () => 0,
      });
      return { added, asked };
    };
    expect(await run(true)).toEqual({
      added: [{ links: listedLinks, topic: "Bread" }],
      asked: ["openOutsideLink"],
    });
    expect(await run(false)).toEqual({ added: [], asked: ["openGroup"] });
  });
});
