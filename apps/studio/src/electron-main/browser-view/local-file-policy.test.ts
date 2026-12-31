import {
  type OnBeforeRequestListenerDetails,
  type Session,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { EventEmitter } from "node:events";
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { withResolvers } from "radashi";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { guests } from "./guest-registry";
import {
  confineLocalPagesToTheirFolder,
  isAllowedGuestRequest,
  isAllowedLocalDownload,
  isAllowedLocalRequest,
  leadsBesidePage,
  localFileResponse,
  mayPageNavigateTo,
  refuseLocalFilesIn,
} from "./local-file-policy";

const { downloads, downloadToRead, liveFrames, userData } = vi.hoisted(() => ({
  /** The person's Downloads folder, where a page reaches only itself. */
  downloads: { dir: "/mock/downloads" },
  /** The wait for a file kept by name only, which every file here is not. */
  downloadToRead: vi.fn<
    (file: string, signal?: AbortSignal) => Promise<boolean>
  >(() => Promise.resolve(false)),
  liveFrames: new Set<string>(),
  /** Electron's userData, this computer's folder. */
  userData: { dir: "/mock/user/data" },
}));

vi.mock("@/electron-main/lib/cloud-download", () => ({ downloadToRead }));

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) =>
      name === "downloads" ? downloads.dir : userData.dir,
    on: vi.fn(),
  },
  webFrameMain: {
    fromId: (processId: number, routingId: number) =>
      liveFrames.has(`${processId}:${routingId}`) ? {} : undefined,
  },
}));

const FOLDER = "file:///Users/casey/Documents/Instrument/report";
const PAGE = `${FOLDER}/index.html`;

let nextContentsId = 1;
let nextRoutingId = 1;

/**
 * A guest as the main process sees it: frames that load documents, and a
 * page script that can rewrite a frame's address without loading one. Only
 * the fields the policy reads are real, so the doubles are shaped on the way
 * in.
 */
function guest() {
  // Electron's WebContents is a Node EventEmitter.
  const contents = Object.assign(new EventEmitter(), { id: nextContentsId++ });
  guests.track(contents as unknown as WebContents, "webview");

  const frame = () => {
    const self = { processId: 4, routingId: nextRoutingId++, url: "" };
    liveFrames.add(`${self.processId}:${self.routingId}`);
    return self;
  };
  type Frame = ReturnType<typeof frame>;

  return {
    contents,
    frame,
    /** A cross-document navigation the frame committed. */
    load: (target: Frame, url: string) => {
      target.url = url;
      contents.emit(
        "did-frame-navigate",
        {},
        url,
        -1,
        "",
        false,
        target.processId,
        target.routingId,
      );
    },
    /** `history.pushState` in the frame: its address moves, its document does not. */
    pushState: (target: Frame, url: string) => {
      target.url = url;
      contents.emit(
        "did-navigate-in-page",
        {},
        url,
        false,
        target.processId,
        target.routingId,
      );
    },
    read: (
      from: Frame | null,
      url: string,
      resourceType: OnBeforeRequestListenerDetails["resourceType"] = "xhr",
    ) =>
      isAllowedLocalRequest({
        frame: from as unknown as WebFrameMain,
        resourceType,
        url,
        webContentsId: contents.id,
      }),
  };
}

/** A guest whose main frame has loaded the report page. */
function pageGuest() {
  const g = guest();
  const main = g.frame();
  g.load(main, PAGE);
  return { ...g, main };
}

describe("isAllowedLocalRequest", () => {
  it.each([
    ["a picture beside the page", `${FOLDER}/chart.png`, "image"],
    ["a stylesheet in a subfolder", `${FOLDER}/css/site.css`, "stylesheet"],
    ["data fetched from beside the page", `${FOLDER}/data.json`, "xhr"],
    ["a frame from beside the page", `${FOLDER}/embed.html`, "subFrame"],
  ] as const)("lets a page read %s", (_case, url, resourceType) => {
    const { main, read } = pageGuest();
    expect(read(main, url, resourceType)).toBe(true);
  });

  it.each([
    [
      "a file above the page",
      "file:///Users/casey/Documents/Instrument/notes.md",
      "xhr",
    ],
    [
      "a file beside the page's folder",
      "file:///Users/casey/Documents/Instrument/other/x.json",
      "xhr",
    ],
    ["a file anywhere else", "file:///Users/casey/.ssh/id_rsa", "xhr"],
    [
      "a folder named like the page's folder",
      "file:///Users/casey/Documents/Instrument/report-archive/x.json",
      "xhr",
    ],
    ["an encoded climb out of the folder", `${FOLDER}/%2E%2E/notes.md`, "xhr"],
    [
      "the task's private directory beside the page",
      `${FOLDER}/.instrument/chat.db`,
      "xhr",
    ],
    [
      "a picture drawn from outside the folder",
      "file:///Users/casey/Pictures/private.jpg",
      "image",
    ],
    [
      "a picture on another computer named like one beside it",
      "file://server.example/Users/casey/Documents/Instrument/report/chart.png",
      "image",
    ],
  ] as const)("refuses a page %s", (_case, url, resourceType) => {
    const { main, read } = pageGuest();
    expect(read(main, url, resourceType)).toBe(false);
  });

  it("refuses a read from a frame with no address of its own", () => {
    const { read } = pageGuest();
    expect(read(null, `${FOLDER}/data.json`)).toBe(false);
  });

  it("refuses a read from a page that is not a file", () => {
    const { load, main, read } = pageGuest();
    load(main, "https://example.test/");
    expect(read(main, `${FOLDER}/data.json`)).toBe(false);
  });

  it("refuses a read from a frame whose document was never seen", () => {
    const { frame, read } = pageGuest();
    const unknown = frame();
    unknown.url = PAGE;
    expect(read(unknown, `${FOLDER}/data.json`)).toBe(false);
  });

  it("refuses a read from a frame of a guest that was never tracked", () => {
    const { main } = pageGuest();
    expect(
      isAllowedLocalRequest({
        frame: main as unknown as WebFrameMain,
        resourceType: "xhr",
        url: `${FOLDER}/data.json`,
        webContentsId: -1,
      }),
    ).toBe(false);
  });

  it("forgets a guest's documents once it is gone", () => {
    const { contents, main, read } = pageGuest();
    contents.emit("destroyed");
    expect(read(main, `${FOLDER}/data.json`)).toBe(false);
  });

  describe("a page that rewrites its own address", () => {
    it.each([
      ["the root", "/", "file:///etc/hosts"],
      ["another folder", "/etc/z.html", "file:///etc/hosts"],
      [
        "a folder beside its own",
        "../outside/x.html",
        "file:///Users/casey/Documents/Instrument/outside/secret.txt",
      ],
      [
        "a sibling path above its folder",
        "../sibling.html",
        "file:///Users/casey/Documents/Instrument/notes.md",
      ],
    ])(
      "is still judged by the document it loaded after moving to %s",
      (_case, pushed, target) => {
        const { main, pushState, read } = pageGuest();
        pushState(main, new URL(pushed, PAGE).href);
        expect(read(main, target)).toBe(false);
        expect(read(main, `${FOLDER}/chart.png`, "image")).toBe(true);
      },
    );
  });

  it("follows a frame that loads a document in another folder", () => {
    const { load, main, read } = pageGuest();
    load(main, "file:///Users/casey/Desktop/other/page.html");
    expect(read(main, "file:///Users/casey/Desktop/other/pic.png")).toBe(true);
    expect(read(main, `${FOLDER}/chart.png`)).toBe(false);
  });

  it("judges a frame inside the page by the document it loaded", () => {
    const { frame, load, main, pushState, read } = pageGuest();
    const inner = frame();
    load(inner, `${FOLDER}/embed/inner.html`);
    expect(read(inner, `${FOLDER}/embed/pic.png`, "image")).toBe(true);
    expect(read(inner, `${FOLDER}/chart.png`, "image")).toBe(false);
    pushState(inner, PAGE);
    expect(read(inner, `${FOLDER}/chart.png`, "image")).toBe(false);
    expect(read(main, `${FOLDER}/chart.png`, "image")).toBe(true);
  });

  it("forgets a frame that is gone", () => {
    const { frame, load, read } = pageGuest();
    const inner = frame();
    load(inner, `${FOLDER}/embed/inner.html`);
    liveFrames.delete(`${inner.processId}:${inner.routingId}`);
    load(frame(), PAGE);
    expect(read(inner, `${FOLDER}/embed/pic.png`, "image")).toBe(false);
  });

  // Where the person goes is theirs: a link they follow, a file they open.
  it("lets the frame itself move to another file", () => {
    const { main, read } = pageGuest();
    expect(
      read(main, "file:///Users/casey/Desktop/other.html", "mainFrame"),
    ).toBe(true);
  });

  it("never lets the frame move into a private directory", () => {
    const { main, read } = pageGuest();
    expect(
      read(
        main,
        "file:///Users/casey/tasks/a/.instrument/chat.db",
        "mainFrame",
      ),
    ).toBe(false);
  });
});

describe("isAllowedGuestRequest", () => {
  const navigate = (role: "popup" | "webview" | undefined, url: string) =>
    isAllowedGuestRequest({
      frame: null,
      resourceType: "mainFrame",
      role,
      url,
    });

  it("lets a guest move to another file", () => {
    expect(navigate("webview", "file:///Users/casey/Desktop/other.html")).toBe(
      true,
    );
  });

  // A local page opens a popup to any web address, then sends it to a file:
  // the opener would read that file through its handle, one `file://` origin
  // to another.
  it("never shows a file in a popup a page opened", () => {
    expect(navigate("popup", "file:///etc/hosts")).toBe(false);
  });

  // A guest's first navigation after a launch names no contents at all.
  it("lets a navigation that names no contents reach its file", () => {
    expect(navigate(undefined, "file:///Users/casey/Desktop/page.html")).toBe(
      true,
    );
  });
});

describe("localFileResponse", () => {
  const request = (
    webContentsId: number | undefined,
    url: string,
    frame: null | { processId: number; routingId: number } = null,
    resourceType: OnBeforeRequestListenerDetails["resourceType"] = "mainFrame",
  ) =>
    localFileResponse({
      frame: frame as unknown as WebFrameMain,
      resourceType,
      url,
      webContentsId,
    });

  it("refuses a file page in a popup a page opened", async () => {
    // Electron's WebContents is a Node EventEmitter.
    const popup = Object.assign(new EventEmitter(), { id: nextContentsId++ });
    guests.track(popup as unknown as WebContents, "popup");
    expect(await request(popup.id, "file:///etc/hosts")).toEqual({
      cancel: true,
    });
  });

  it("lets a guest's navigation, or one naming no contents, reach its file", async () => {
    const { contents } = pageGuest();
    expect(await request(contents.id, `${FOLDER}/other.html`)).toEqual({});
    expect(await request(undefined, `${FOLDER}/other.html`)).toEqual({});
  });

  it("answers a page's reads by its folder", async () => {
    const { contents, main } = pageGuest();
    expect(
      await request(contents.id, `${FOLDER}/chart.png`, main, "image"),
    ).toEqual({});
    expect(
      await request(contents.id, "file:///etc/hosts", main, "image"),
    ).toEqual({ cancel: true });
  });
});

describe("refuseLocalFilesIn", () => {
  const navigateTo = (url: string) => {
    let listener:
      | ((event: { preventDefault: () => void; url: string }) => void)
      | undefined;
    refuseLocalFilesIn({
      on: ((_name: string, handler: typeof listener) => {
        listener = handler;
      }) as unknown as WebContents["on"],
    });
    let isPrevented = false;
    listener?.({
      preventDefault: () => {
        isPrevented = true;
      },
      url,
    });
    return isPrevented;
  };

  it.each([
    ["a file", "file:///etc/hosts", true],
    ["a file in capitals", "FILE:///etc/hosts", true],
    ["a website", "https://accounts.example.com/", false],
  ])("refuses a popup's navigation to %s: %s", (_case, url, isRefused) => {
    expect(navigateTo(url)).toBe(isRefused);
  });

  it("still confines a guest page's reads to its folder", () => {
    const { contents, main } = pageGuest();
    const read = (url: string) =>
      isAllowedGuestRequest({
        frame: main as unknown as WebFrameMain,
        resourceType: "xhr",
        role: "webview",
        url,
        webContentsId: contents.id,
      });
    expect(read(`${FOLDER}/data.json`)).toBe(true);
    expect(read("file:///etc/hosts")).toBe(false);
  });
});

describe("a symlink beside the page", () => {
  let root: string;
  const at = (...segments: string[]) =>
    pathToFileURL(path.join(root, ...segments)).href;

  beforeAll(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "local-file-policy-")),
    );
    await fs.mkdir(path.join(root, "site"));
    await fs.mkdir(path.join(root, "elsewhere"));
    await fs.writeFile(path.join(root, "site/page.html"), "");
    await fs.writeFile(path.join(root, "site/data.json"), "");
    await fs.writeFile(path.join(root, "elsewhere/secret.txt"), "");
    await fs.symlink(
      path.join(root, "elsewhere"),
      path.join(root, "site/leak"),
      "junction",
    );
  });

  afterAll(async () => {
    await fs.rm(root, { force: true, recursive: true });
  });

  it("refuses a page's read through it", async () => {
    const g = guest();
    const main = g.frame();
    g.load(main, at("site/page.html"));
    const read = (url: string) =>
      localFileResponse({
        frame: main as unknown as WebFrameMain,
        resourceType: "xhr",
        url,
        webContentsId: g.contents.id,
      });
    expect(await read(at("site/data.json"))).toEqual({});
    expect(await read(at("site/leak/secret.txt"))).toEqual({ cancel: true });
  });

  it("gives a page a picture only in iCloud once it is here, still where it was", async () => {
    const g = guest();
    const main = g.frame();
    g.load(main, at("site/page.html"));
    const readWhile = async (whileDownloading: () => Promise<void>) => {
      const name = "site/album/evicted.png";
      await fs.mkdir(path.join(root, "site/album"), { recursive: true });
      await fs.writeFile(path.join(root, name), "");
      const download = withResolvers<boolean>();
      downloadToRead.mockReturnValueOnce(download.promise);
      let answer: unknown;
      const answered = localFileResponse({
        frame: main as unknown as WebFrameMain,
        resourceType: "image",
        url: at(name),
        webContentsId: g.contents.id,
      }).then((response) => {
        answer = response;
      });
      await vi.waitFor(() => {
        expect(downloadToRead).toHaveBeenLastCalledWith(
          path.join(root, name),
          undefined,
        );
      });
      expect(answer).toBeUndefined();
      await whileDownloading();
      download.resolve(true);
      await answered;
      return answer;
    };

    expect(await readWhile(() => Promise.resolve())).toEqual({});
    downloadToRead.mockClear();
    expect(
      await readWhile(async () => {
        await fs.writeFile(path.join(root, "elsewhere/evicted.png"), "");
        await fs.rm(path.join(root, "site/album"), { recursive: true });
        await fs.symlink(
          path.join(root, "elsewhere"),
          path.join(root, "site/album"),
          "junction",
        );
      }),
    ).toEqual({ cancel: true });
  });

  it("stops waiting for a picture only in iCloud once its page has gone", async () => {
    const g = guest();
    const main = g.frame();
    g.load(main, at("site/page.html"));
    const webRequest = {
      onBeforeRequest: vi.fn(),
      onErrorOccurred: vi.fn(),
    };
    confineLocalPagesToTheirFolder(
      // `as`: the two listeners the policy sets.
      { webRequest } as unknown as Session,
      () => ({}),
    );
    const signals: (AbortSignal | undefined)[] = [];
    for (const id of [1, 2]) {
      downloadToRead.mockImplementationOnce((_file, signal) => {
        signals.push(signal);
        return withResolvers<boolean>().promise;
      });
      webRequest.onBeforeRequest.mock.lastCall?.[1](
        {
          frame: main,
          id,
          resourceType: "image",
          url: at("site/data.json"),
          webContentsId: g.contents.id,
        },
        vi.fn(),
      );
    }
    await vi.waitFor(() => {
      expect(signals).toHaveLength(2);
    });

    webRequest.onErrorOccurred.mock.lastCall?.[1]({ id: 1 });
    expect(signals.filter((signal) => signal?.aborted)).toHaveLength(1);
  });

  it("reaches only where it really leads", async () => {
    const page = at("site/page.html");
    expect(await leadsBesidePage(at("site/data.json"), page)).toBe(true);
    expect(await leadsBesidePage(at("site/leak/secret.txt"), page)).toBe(false);
    expect(await leadsBesidePage(at("site/missing.json"), page)).toBe(true);
  });

  it.each([
    { expected: true, file: "site/data.json" },
    { expected: false, file: "site/leak/secret.txt" },
    { expected: false, file: "elsewhere/secret.txt" },
  ])("downloads $file: $expected", ({ expected, file }) => {
    expect(isAllowedLocalDownload(at(file), at("site/page.html"))).toBe(
      expected,
    );
  });

  it("downloads no local file for a page that is not one", () => {
    expect(
      isAllowedLocalDownload(at("site/data.json"), "https://example.com/"),
    ).toBe(false);
  });
});

// On Windows a folder also answers to a short name, which `realpathSync` keeps
// and its native form writes out. Stood in for here by a folder of that name.
describe("a short name beside the page on Windows", () => {
  let root: string;
  const at = (...segments: string[]) =>
    pathToFileURL(path.join(root, ...segments)).href;

  beforeAll(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "short-name-")),
    );
    for (const file of [
      "page.html",
      "INSTRU~1/keys.json",
      "REPORT~1/page.html",
      "REPORT~1/data.json",
      "UNREAD~1/keys.json",
    ]) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), "");
    }
    vi.stubGlobal("process", { ...process, platform: "win32" });
    vi.spyOn(realpathSync, "native").mockImplementation((asked) => {
      const name = String(asked);
      if (name.includes("UNREAD~1")) {
        throw new Error("EISDIR");
      }
      return name
        .replace("INSTRU~1", ".instrument")
        .replace("REPORT~1", "report-pages");
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await fs.rm(root, { force: true, recursive: true });
  });

  it.each([
    ["a record", "INSTRU~1/keys.json", "page.html", false],
    [
      "a file whose name can't be resolved",
      "UNREAD~1/keys.json",
      "page.html",
      false,
    ],
    [
      "a file beside a page in a short folder",
      "REPORT~1/data.json",
      "REPORT~1/page.html",
      true,
    ],
  ])("downloads %s, %s from %s: %s", (_case, file, page, expected) => {
    expect(isAllowedLocalDownload(at(file), at(page))).toBe(expected);
  });
});

// This computer's folder carries no private segment in its names, so it is
// refused as a place: each workspace's keys and browser profiles are in it.
describe("this computer's folder", () => {
  let computerDir: string;
  const at = (...segments: string[]) =>
    pathToFileURL(path.join(computerDir, ...segments)).href;
  const keys = () => at("machine/default/keys/providers.json");
  const cookies = () => at("machine/default/browser/app-session/Cookies");
  const chat = "workspace/chats/2026-10-01-chat";

  beforeAll(async () => {
    computerDir = path.join(
      await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "local-file-user-data-")),
      ),
      "user-data",
    );
    userData.dir = computerDir;
    for (const file of [
      "machine/default/keys/providers.json",
      "machine/default/browser/app-session/Cookies",
      "machine/default/page.html",
      `${chat}/index.html`,
      `${chat}/style.css`,
    ]) {
      await fs.mkdir(path.dirname(path.join(computerDir, file)), {
        recursive: true,
      });
      await fs.writeFile(path.join(computerDir, file), "");
    }
    await fs.symlink(
      path.join(computerDir, "machine/default/keys"),
      path.join(computerDir, chat, "keys"),
      "junction",
    );
  });

  afterAll(async () => {
    userData.dir = "/mock/user/data";
    await fs.rm(path.dirname(computerDir), { force: true, recursive: true });
  });

  const response = (
    url: string,
    from?: { contents: { id: number }; main: unknown },
  ) =>
    localFileResponse({
      frame: (from?.main ?? null) as WebFrameMain,
      resourceType: from ? "xhr" : "mainFrame",
      url,
      webContentsId: from?.contents.id,
    });

  /** A guest whose main frame has loaded the page at `page`. */
  const showing = (page: string) => {
    const g = guest();
    const main = g.frame();
    g.load(main, at(page));
    return { ...g, main };
  };

  it("refuses a page beside a workspace's keys and cookies both", async () => {
    const beside = showing("machine/default/page.html");
    expect(await response(keys(), beside)).toEqual({ cancel: true });
    expect(await response(cookies(), beside)).toEqual({ cancel: true });
    expect(
      isAllowedLocalDownload(keys(), at("machine/default/page.html")),
    ).toBe(false);
  });

  it("refuses a navigation to them, by name or through a symlink", async () => {
    expect(await response(keys())).toEqual({ cancel: true });
    expect(await response(cookies())).toEqual({ cancel: true });
    expect(await response(at(chat, "keys/providers.json"))).toEqual({
      cancel: true,
    });
  });

  it("serves a page in a workspace kept there, and what is beside it", async () => {
    expect(await response(at(chat, "index.html"))).toEqual({});
    expect(
      await response(at(chat, "style.css"), showing(`${chat}/index.html`)),
    ).toEqual({});
  });
});

// Downloads is a pile of unrelated files a browser dropped there, so a page
// in it needs none of them, and a page from the internet kept there by a
// link can be opened straight away because it reads none of them.
describe("a page in the Downloads folder", () => {
  let root: string;
  const at = (...segments: string[]) =>
    pathToFileURL(path.join(root, ...segments)).href;

  beforeAll(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "downloads-page-")),
    );
    downloads.dir = path.join(root, "Downloads");
    for (const file of [
      "Downloads/page.html",
      "Downloads/other.html",
      "Downloads/notes.txt",
      "Downloads/site/index.html",
      "Downloads/site/chart.png",
      "Work/page.html",
      "Work/chart.png",
    ]) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), "");
    }
    // A folder elsewhere by name that is Downloads where it really leads.
    await fs.symlink(
      path.join(root, "Downloads"),
      path.join(root, "Work", "pile"),
      "junction",
    );
  });

  afterAll(async () => {
    downloads.dir = "/mock/downloads";
    await fs.rm(root, { force: true, recursive: true });
  });

  /** A guest whose main frame has loaded the page at `page`. */
  const showing = (page: string) => {
    const g = guest();
    const main = g.frame();
    g.load(main, at(page));
    return {
      ...g,
      main,
      read: (url: string) =>
        localFileResponse({
          frame: main as unknown as WebFrameMain,
          resourceType: "xhr",
          url,
          webContentsId: g.contents.id,
        }),
    };
  };

  it("reads itself and nothing beside or below it", async () => {
    const { read } = showing("Downloads/page.html");
    expect(await read(at("Downloads/page.html"))).toEqual({});
    expect(await read(at("Downloads/other.html"))).toEqual({ cancel: true });
    expect(await read(at("Downloads/notes.txt"))).toEqual({ cancel: true });
    expect(await read(at("Downloads/site/chart.png"))).toEqual({
      cancel: true,
    });
  });

  it("is held to the rule anywhere below the folder", async () => {
    const { read } = showing("Downloads/site/index.html");
    expect(await read(at("Downloads/site/index.html"))).toEqual({});
    expect(await read(at("Downloads/site/chart.png"))).toEqual({
      cancel: true,
    });
  });

  it("is held to the rule where its folder really leads", async () => {
    const { read } = showing("Work/pile/page.html");
    expect(await read(at("Work/pile/page.html"))).toEqual({});
    expect(await read(at("Work/pile/other.html"))).toEqual({ cancel: true });
  });

  it("leaves a page elsewhere its folder", async () => {
    const { read } = showing("Work/page.html");
    expect(await read(at("Work/chart.png"))).toEqual({});
  });

  it("downloads nothing but itself", () => {
    const page = at("Downloads/page.html");
    expect(isAllowedLocalDownload(page, page)).toBe(true);
    expect(isAllowedLocalDownload(at("Downloads/other.html"), page)).toBe(
      false,
    );
    expect(isAllowedLocalDownload(at("Downloads/site/chart.png"), page)).toBe(
      false,
    );
    expect(
      isAllowedLocalDownload(
        at("Work/pile/other.html"),
        at("Work/pile/page.html"),
      ),
    ).toBe(false);
    expect(
      isAllowedLocalDownload(at("Work/chart.png"), at("Work/page.html")),
    ).toBe(true);
  });

  it("reaches only itself where names really lead", async () => {
    const page = at("Downloads/page.html");
    expect(await leadsBesidePage(page, page)).toBe(true);
    expect(await leadsBesidePage(at("Downloads/other.html"), page)).toBe(false);
  });
});

describe("mayPageNavigateTo", () => {
  let root: string;
  const at = (...segments: string[]) =>
    pathToFileURL(path.join(root, ...segments)).href;

  beforeAll(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "page-navigation-")),
    );
    await fs.mkdir(path.join(root, "task/output"), { recursive: true });
    await fs.mkdir(path.join(root, "other"));
    await fs.mkdir(path.join(root, "person"));
    await fs.writeFile(path.join(root, "task/output/confine.html"), "");
    await fs.writeFile(path.join(root, "task/index.html"), "");
    await fs.writeFile(path.join(root, "other/secret.txt"), "");
    await fs.writeFile(path.join(root, "person/page.html"), "");
    await fs.symlink(
      path.join(root, "other"),
      path.join(root, "task/leak"),
      "junction",
    );
  });

  afterAll(async () => {
    await fs.rm(root, { force: true, recursive: true });
  });

  const roots = () => [[path.join(root, "task")]];

  it("leaves every navigation alone in a tab no agent is attached to", () => {
    expect(
      mayPageNavigateTo(
        [],
        at("task/output/confine.html"),
        at("other/secret.txt"),
      ),
    ).toBe(true);
  });

  it("lets the agent's page go to another of its files", () => {
    expect(
      mayPageNavigateTo(
        roots(),
        at("task/output/confine.html"),
        at("task/index.html"),
      ),
    ).toBe(true);
  });

  it("keeps the agent's page from a file on another computer", () => {
    const named = new URL(at("task/index.html"));
    named.hostname = "server.example";
    expect(
      mayPageNavigateTo(roots(), at("task/output/confine.html"), named.href),
    ).toBe(false);
  });

  it("lets the agent's page go anywhere that is not a file", () => {
    expect(
      mayPageNavigateTo(
        roots(),
        at("task/output/confine.html"),
        "https://example.com/",
      ),
    ).toBe(true);
  });

  it.each([
    ["a file outside its folders", "other/secret.txt"],
    ["a file through a symlink that leaves them", "task/leak/secret.txt"],
  ])("keeps the agent's page from going to %s", (_label, target) => {
    expect(
      mayPageNavigateTo(roots(), at("task/output/confine.html"), at(target)),
    ).toBe(false);
  });

  it("keeps a page within the folders of each agent attached to its tab", () => {
    const both = [
      ...roots(),
      [path.join(root, "task"), path.join(root, "other")],
    ];
    const to = (target: string) =>
      mayPageNavigateTo(both, at("task/output/confine.html"), at(target));
    expect({
      ofBoth: to("task/index.html"),
      ofOne: to("other/secret.txt"),
    }).toEqual({ ofBoth: true, ofOne: false });
  });

  it("keeps a blank page the agent opened from going to a file", () => {
    expect(
      mayPageNavigateTo(roots(), "about:blank", at("other/secret.txt")),
    ).toBe(false);
  });

  it("leaves the person's own page, which the agent cannot read, to the person", () => {
    expect(
      mayPageNavigateTo(
        roots(),
        at("person/page.html"),
        at("other/secret.txt"),
      ),
    ).toBe(true);
  });
});
