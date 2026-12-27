import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { printingService } from "./printing";

/** Chromium as the print windows use it: a page that asks for `asks` as it loads. */
const chromium = vi.hoisted(() => ({
  asks: [] as string[],
  loaded: [] as string[],
  nextId: 1,
  printed: [] as unknown[],
}));

vi.mock("electron", () => {
  type Filter = (
    details: { resourceType: string; url: string; webContentsId?: number },
    callback: (response: { cancel?: boolean }) => void,
  ) => void;
  const makeSession = () => {
    let filter: Filter | undefined;
    return {
      ask: (webContentsId: number, resourceType: string, url: string) => {
        filter?.({ resourceType, url, webContentsId }, ({ cancel }) => {
          if (!cancel) {
            chromium.loaded.push(url);
          }
        });
      },
      setPermissionCheckHandler: () => undefined,
      setPermissionRequestHandler: () => undefined,
      webRequest: {
        onBeforeRequest: (listener: Filter) => {
          filter = listener;
        },
      },
    };
  };
  const sessions = new Map<string, ReturnType<typeof makeSession>>();
  class BrowserWindow {
    readonly webContents;
    readonly #session: ReturnType<typeof makeSession>;
    constructor(options: {
      webPreferences: { session: ReturnType<typeof makeSession> };
    }) {
      this.#session = options.webPreferences.session;
      this.webContents = {
        executeJavaScript: () => Promise.resolve(true),
        id: chromium.nextId++,
        on: () => undefined,
        print: (job: unknown, done: (success: boolean) => void) => {
          chromium.printed.push(job);
          done(true);
        },
        printToPDF: () => Promise.resolve(Buffer.from("%PDF")),
        setWindowOpenHandler: () => undefined,
      };
    }
    destroy() {
      return undefined;
    }
    async loadURL(url: string) {
      const { id } = this.webContents;
      const asks = [...chromium.asks];
      this.#session.ask(id, "mainFrame", url);
      // Another window's page loads while this one does.
      await Promise.resolve();
      for (const asked of asks) {
        this.#session.ask(id, "image", asked);
      }
    }
  }
  return {
    BrowserWindow,
    session: {
      fromPartition: (name: string) => {
        const known = sessions.get(name) ?? makeSession();
        sessions.set(name, known);
        return known;
      },
    },
  };
});

let root: string;
const at = (name: string) => path.join(root, name);
const url = (name: string) => pathToFileURL(at(name)).href;

function write(name: string) {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), "");
}

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "print-pages-")),
  );
  for (const name of [
    "chat/page.html",
    "chat/beside.png",
    "chat/closed/key.png",
    "private/outside.png",
    "pages-of-pdf/pages.html",
    "pages-of-pdf/page-1.png",
  ]) {
    write(name);
  }
  chromium.asks = [];
  chromium.loaded = [];
  chromium.printed = [];
});

afterEach(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

const chatReads = () => ({
  mayNotRead: [at("chat/closed")],
  mayRead: [at("chat")],
});

describe("what a page to print may load", () => {
  it("loads what the chat may read, naming what it was refused", async () => {
    fs.symlinkSync(at("private"), at("chat/link"), "junction");
    chromium.asks = [
      url("chat/beside.png"),
      url("chat/closed/key.png"),
      url("chat/link/outside.png"),
      url("private/outside.png"),
      "https://example.com/tracker.gif",
      "data:image/png;base64,",
    ];

    const { leftOut } = await printingService().pdfOfPage(
      at("chat/page.html"),
      chatReads(),
    );

    expect(chromium.loaded).toEqual([
      url("chat/page.html"),
      url("chat/beside.png"),
      "data:image/png;base64,",
    ]);
    expect(leftOut).toEqual([
      at("chat/closed/key.png"),
      at("chat/link/outside.png"),
      at("private/outside.png"),
    ]);
  });

  it("sends nothing to the printer with a file left out", async () => {
    chromium.asks = [url("private/outside.png")];

    const { leftOut } = await printingService().printSilently({
      copies: 1,
      file: at("chat/page.html"),
      files: chatReads(),
      printer: "Office",
    });

    expect(leftOut).toEqual([at("private/outside.png")]);
    expect(chromium.printed).toEqual([]);
  });

  it("prints a PDF's pages from their own folder, judged for that window alone", async () => {
    chromium.asks = [url("pages-of-pdf/page-1.png")];
    const job = { copies: 1, printer: "Office" };

    const [pdf, page] = await Promise.all([
      printingService().printSilently({
        ...job,
        file: at("pages-of-pdf/pages.html"),
        files: { mayNotRead: [], mayRead: [at("pages-of-pdf")] },
      }),
      printingService().printSilently({
        ...job,
        file: at("chat/page.html"),
        files: chatReads(),
      }),
    ]);

    expect(pdf.leftOut).toEqual([]);
    expect(page.leftOut).toEqual([at("pages-of-pdf/page-1.png")]);
    expect(chromium.printed).toHaveLength(1);
  });
});
