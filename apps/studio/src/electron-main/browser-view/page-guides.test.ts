import { type Draft, type DraftsSnapshot } from "@/shared/drafts";
import { type GuideProgress } from "@/shared/guides";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import { type ChatId } from "@instrument-org/workspace/schemas";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { type BrowserEntry } from "./entry";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { requestText } from "./guide-progress";
import {
  guideStepOf,
  serveGuides,
  startFirstStepOf,
  writeGuidesAs,
} from "./page-guides";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
const workspace = { dir: "" };
// The real store, unwatched, so each one a test opens is closed after it.
const opened = vi.hoisted((): SyncedStore[] => []);
vi.mock("@instrument-org/workspace/synced-stores", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@instrument-org/workspace/synced-stores")
    >();
  return {
    ...real,
    openSyncedStore: vi.fn(async (options) => {
      const store = await real.openSyncedStore({ ...options, watch: false });
      opened.push(store);
      return store;
    }),
  };
});

const DEVICE = "dev_AAAAAAAA" as DeviceId;
const CHAT = "2026-12-08-pricing-comparison" as ChatId;
const QUOTE = "Compare pricing · Step 1 · Collect the plans";

let copier: CopierClient;
/** The devices folder in main's place, with no workspace places installed. */
const devicesDir = () => copier.localDir;

beforeEach(() => {
  workspace.dir = fs.mkdtempSync(path.join(os.tmpdir(), "page-guides-"));
  copier = startMainPlace({ device: DEVICE, rootDir: workspace.dir });
  writeGuidesAs(DEVICE);
  vi.mocked(openSyncedStore).mockClear();
});

afterEach(() => {
  for (const store of opened.splice(0)) {
    store.close();
  }
  copier.stop();
  fs.rmSync(workspace.dir, { force: true, recursive: true });
});

/** Serves the guides over drafts a test changes, answering the change. */
function serve() {
  let listener: ((snapshot: DraftsSnapshot) => void) | undefined;
  serveGuides({
    drafts: {
      stage: () => Promise.reject(new Error("not staged here")),
      unstage: () => Promise.resolve(true),
      watch: (each) => {
        listener = each;
      },
    },
    entryOf: () => undefined,
    personUsedAt: () => undefined,
    windows: {
      open: () => {},
      start: () => Promise.reject(new Error("not started here")),
      statusOf: () => ({}),
      takeOut: () => {},
      watch: () => {},
    },
  });
  return (drafts: Draft[]) => listener?.({ acks: {}, drafts });
}

const sentDraft = (id: string): Draft => ({
  createdAt: 1,
  id,
  send: { chatId: CHAT, messageId: "m1", stage: "sent" },
  updatedAt: 1,
  words: requestText(QUOTE, "Find each plan's price."),
});

describe("the guides at a change to the drafts", () => {
  it("opens no store in a workspace no guide was used in", async () => {
    const change = serve();
    change([sentDraft("d1")]);
    change([]);
    // Each change looks for the store's files before opening it.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(openSyncedStore).not.toHaveBeenCalled();
  });

  it("settles a request an earlier run kept once its draft is sent", async () => {
    const earlier = await openSyncedStore({
      device: DEVICE,
      devicesDir: devicesDir(),
      domain: "guides",
    });
    await earlier.apply([
      {
        key: "pricing",
        t: "set",
        value: {
          steps: {
            plans: {
              request: { digest: "d", draft: "d1", quote: QUOTE },
            },
          },
        } satisfies GuideProgress,
      },
    ]);
    vi.mocked(openSyncedStore).mockClear();

    serve()([sentDraft("d1")]);

    await vi.waitFor(async () => {
      const store = await openSyncedStore({
        device: DEVICE,
        devicesDir: devicesDir(),
        domain: "guides",
      });
      expect(store.get("pricing")).toMatchObject({
        steps: { plans: { chat: CHAT } },
      });
    });
  });
});

const GUIDE = "pricing-comparison";

/**
 * Serves a guide open in a tab, pressed by the person `pressedMsAgo`
 * before each call, and answers a call from its page.
 */
function servePage({
  body = "",
  pressedMsAgo = 0,
  startsIn,
}: {
  /** The page's markup after its declaration. */
  body?: string;
  pressedMsAgo?: number;
  /** The draft the window writes a step's request into. */
  startsIn?: string;
} = {}) {
  const file = path.join(workspace.dir, "guide.html");
  fs.writeFileSync(
    file,
    `<title>Compare pricing</title><script type="application/json" id="instrument-page">{"kind":"guide","id":"${GUIDE}"}</script>${body}`,
  );
  const mainFrame = {};
  const guest = {
    getURL: () => pathToFileURL(file).href,
    id: 7,
    isDestroyed: () => false,
    mainFrame,
    on: vi.fn(),
    once: vi.fn(),
    send: vi.fn(),
  };
  let listener: ((snapshot: DraftsSnapshot) => void) | undefined;
  const open = vi.fn();
  const start = vi.fn(
    (_entry: unknown, _guest: unknown, _ask: { words: string }) =>
      startsIn === undefined
        ? Promise.reject(new Error("not started here"))
        : Promise.resolve(startsIn),
  );
  const takeOut = vi.fn();
  const unstage = vi.fn(() => Promise.resolve(true));
  vi.mocked(ipcMain.handle).mockClear();
  vi.mocked(ipcMain.on).mockClear();
  serveGuides({
    drafts: {
      stage: () => Promise.reject(new Error("not staged here")),
      unstage,
      watch: (each) => {
        listener = each;
      },
    },
    entryOf: () => ({ targetId: "tab" }) as unknown as BrowserEntry,
    personUsedAt: () => Date.now() - pressedMsAgo,
    windows: {
      open,
      start,
      statusOf: () => ({}),
      takeOut,
      watch: () => {},
    },
  });
  const handler = vi.mocked(ipcMain.handle).mock.calls[0]?.[1];
  const call = (op: string, more: object = {}): Promise<unknown> =>
    Promise.resolve(
      handler?.(
        {
          sender: guest,
          senderFrame: mainFrame,
        } as unknown as IpcMainInvokeEvent,
        { op, ...more },
      ),
    );
  const change = (drafts: Draft[]) => listener?.({ acks: {}, drafts });
  /**
   * Boots the page as a guide, has real input follow a link to `followed`
   * when given, then has the page go to `url`, answering whether it went
   * there in the tab.
   */
  const navigate = (url: string, followed?: string) => {
    const on = (channel: string) =>
      vi
        .mocked(ipcMain.on)
        .mock.calls.findLast(([each]) => each === channel)?.[1];
    on("guide:boot")?.({ sender: guest, senderFrame: mainFrame } as never);
    if (followed !== undefined) {
      on("guide:link")?.(
        { sender: guest, senderFrame: mainFrame } as never,
        followed,
      );
    }
    const willNavigate = guest.on.mock.calls.find(
      ([name]) => name === "will-navigate",
    )?.[1] as ((event: object) => void) | undefined;
    const preventDefault = vi.fn();
    willNavigate?.({ isMainFrame: true, preventDefault, url });
    return preventDefault.mock.calls.length === 0;
  };
  /** Loads the page: its preload's boot, then the end of the load. */
  const load = () => {
    vi.mocked(ipcMain.on).mock.calls.findLast(
      ([each]) => each === "guide:boot",
    )?.[1]({ sender: guest, senderFrame: mainFrame } as never);
    for (const [name, loaded] of guest.once.mock.calls) {
      if (name === "did-finish-load") {
        (loaded as () => void)();
      }
    }
  };
  return { call, change, file, load, navigate, open, start, takeOut, unstage };
}

describe("starting a guide over", () => {
  const store = (device = DEVICE) =>
    openSyncedStore({ device, devicesDir: devicesDir(), domain: "guides" });

  const kept = {
    steps: {
      plans: { chat: CHAT, sentOrder: 1 },
      table: {
        request: {
          digest: "d",
          draft: "d2",
          files: [{ name: "plans.csv", sha256: "abc" }],
          quote: "Compare pricing · Step 2 · Make the comparison",
        },
      },
    },
  } satisfies GuideProgress;
  const waiting: Draft = {
    createdAt: 1,
    id: "d2",
    updatedAt: 1,
    words: requestText(kept.steps.table.request.quote, "Make the table."),
  };

  it("clears every step and takes a waiting request out of its box, and an undo puts the steps back", async () => {
    await (await store()).apply([{ key: GUIDE, t: "set", value: kept }]);
    const page = servePage();
    page.change([waiting]);

    expect(await page.call("reset")).toEqual({});
    expect((await store()).get(GUIDE)).toBeUndefined();
    expect(page.takeOut).toHaveBeenCalledWith(expect.anything(), ["d2"]);
    expect(page.unstage).toHaveBeenCalledWith({
      draftId: "d2",
      name: "plans.csv",
      sha256: "abc",
    });

    expect(await page.call("restore")).toMatchObject({
      plans: { chat: CHAT, status: "working" },
    });
    expect((await store()).get(GUIDE)).toEqual({
      steps: { plans: kept.steps.plans, table: {} },
    });
    expect(await page.call("restore")).toBeNull();
  });

  it("puts nothing back once another computer changed the guide after it was cleared", async () => {
    await (await store()).apply([{ key: GUIDE, t: "set", value: kept }]);
    const page = servePage();
    await page.call("reset");
    const progress = { steps: { plans: { checked: true } } };
    await (
      await store("dev_BBBBBBBB" as DeviceId)
    ).apply([{ key: GUIDE, t: "set", value: progress }]);

    expect(await page.call("restore")).toBeNull();
    expect((await store()).get(GUIDE)).toEqual(progress);
  });

  it("clears nothing without a press of the person's", async () => {
    await (await store()).apply([{ key: GUIDE, t: "set", value: kept }]);
    const page = servePage({ pressedMsAgo: 5000 });

    expect(await page.call("reset")).toBeNull();
    expect((await store()).get(GUIDE)).toEqual(kept);
  });

  it("answers when the guide's progress last changed", async () => {
    const page = servePage();
    expect(await page.call("changedAt")).toBeNull();
    await page.call("check", { done: true, step: "plans" });

    expect(await page.call("changedAt")).toBe(
      (await store()).changedAt(GUIDE)?.getTime(),
    );
  });
});

describe("a guide opened to be started", () => {
  const body = `<section data-step="plans"><span class="g-num">1</span><h2>Collect the plans</h2><template data-prompt>Find each plan's price.</template><button data-start>Start</button></section>`;

  it("writes its first step's request as the step's button does, once", async () => {
    const page = servePage({ body, startsIn: "d1" });
    startFirstStepOf(page.file);
    page.load();

    await vi.waitFor(() => {
      expect(page.start.mock.calls.map(([, , { words }]) => words)).toEqual([
        requestText(QUOTE, "Find each plan's price."),
      ]);
    });
    page.change([sentDraft("d1")]);

    const again = servePage({ body });
    again.load();
    expect(again.start).not.toHaveBeenCalled();
  });

  it("only opens a guide the person has been through steps of", async () => {
    const page = servePage({ body });
    await page.call("check", { done: true, step: "plans" });
    startFirstStepOf(page.file);
    const reads = vi.spyOn(fs.promises, "readFile");
    page.load();

    await vi.waitFor(() => {
      expect(reads).toHaveBeenCalledWith(page.file, "utf8");
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(page.start).not.toHaveBeenCalled();
    reads.mockRestore();
  });
});

describe("a guide's call", () => {
  it.each([
    ["marks the step just after the person's press", 0, true],
    ["marks nothing for the page on its own", 5000, false],
  ])("%s", async (_name, pressedMsAgo, isMarked) => {
    const page = servePage({ pressedMsAgo });
    await page.call("check", { done: true, step: "plans" });

    const store = await openSyncedStore({
      device: DEVICE,
      devicesDir: devicesDir(),
      domain: "guides",
    });
    expect(store.get(GUIDE) !== undefined).toBe(isMarked);
  });
});

describe("an address a guide goes to", () => {
  const PLANS = "https://example.com/plans";
  it.each([
    ["opens beside the guide as the link real input followed", PLANS, true],
    [
      "opens nothing when the page goes there on its own, just after a press",
      undefined,
      false,
    ],
    [
      "opens nothing when the page goes elsewhere than the link followed",
      "https://example.com/help",
      false,
    ],
  ])("%s", (_name, followed, isOpened) => {
    const page = servePage();

    expect(page.navigate(PLANS, followed)).toBe(false);
    expect(page.open.mock.calls.length > 0).toBe(isOpened);
  });
});

describe("the note on a message a guide's request is sent as", () => {
  const STEPS = `
    <section data-step="plans"><h2>Collect the plans</h2></section>
    <section data-step="table"><h2>Make the comparison</h2></section>
    <section data-step="pick"><h2>Pick one</h2></section>`;
  const QUOTED = "Compare pricing · Step 2 · Make the comparison";

  /** Presses step 2's button, which writes its request into draft d5. */
  async function started() {
    const page = servePage({ body: STEPS, startsIn: "d5" });
    const starting = page.call("start", {
      step: "table",
      title: "Step 2 · Make the comparison",
      words: "Make the table.",
    });
    await vi.waitFor(() => {
      page.change([
        {
          createdAt: 1,
          id: "d5",
          updatedAt: 1,
          words: requestText(QUOTED, "Make the table."),
        },
      ]);
      return starting;
    });
    return page;
  }

  it("names the guide by its file and every step, read from the file on disk", async () => {
    const page = await started();

    expect(
      await guideStepOf({
        draftId: "d5",
        prompt: requestText(QUOTED, "Make the table, in euros."),
      }),
    ).toEqual({
      guide: { title: "Compare pricing", url: pathToFileURL(page.file).href },
      step: "table",
      steps: [
        { id: "plans", title: "Collect the plans" },
        { id: "table", title: "Make the comparison" },
        { id: "pick", title: "Pick one" },
      ],
    });
  });

  it("takes the characters no one sees out of the guide's title, its steps and the request's words", async () => {
    const hidden = "\u{E0049}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065}";
    const page = servePage({
      body: `<section data-step="plans"><h2>Collect\u200B the plans${hidden}</h2></section>`,
      startsIn: "d6",
    });
    fs.writeFileSync(
      page.file,
      fs
        .readFileSync(page.file, "utf8")
        .replace("Compare pricing", `Compare\u202E pricing${hidden}`),
    );
    const quoted = "Compare pricing · Step 1 · Collect the plans";
    const starting = page.call("start", {
      step: "plans",
      title: `Step 1 · Collect the plans${hidden}`,
      words: `Find each plan's price.${hidden}`,
    });
    await vi.waitFor(() => {
      page.change([
        {
          createdAt: 1,
          id: "d6",
          updatedAt: 1,
          words: requestText(quoted, "Find each plan's price."),
        },
      ]);
      return starting;
    });

    expect(page.start.mock.calls[0]?.[2].words).toBe(
      requestText(quoted, "Find each plan's price."),
    );
    expect(
      await guideStepOf({
        draftId: "d6",
        prompt: requestText(quoted, "Find each plan's price."),
      }),
    ).toMatchObject({
      guide: { title: "Compare pricing" },
      steps: [{ id: "plans", title: "Collect the plans" }],
    });
  });

  it("names the guide's files still in the draft", async () => {
    const page = servePage({ body: STEPS });
    await (
      await openSyncedStore({
        device: DEVICE,
        devicesDir: devicesDir(),
        domain: "guides",
      })
    ).apply([
      {
        key: GUIDE,
        t: "set",
        value: {
          steps: {
            table: {
              request: {
                digest: "d",
                draft: "d7",
                file: page.file,
                files: [
                  { name: "sort_downloads.py", sha256: "a" },
                  { name: "rules.txt", sha256: "b" },
                ],
                quote: QUOTED,
              },
            },
          },
        } satisfies GuideProgress,
      },
    ]);
    const words = requestText(QUOTED, "Make the table.");
    const inFolder = (name: string) => ({
      kind: "file" as const,
      mediaType: "text/plain",
      name,
      path: path.join(workspace.dir, "d7", name),
      size: 1,
    });
    page.change([
      {
        createdAt: 1,
        id: "d7",
        inFolder: [inFolder("sort_downloads.py"), inFolder("notes.md")],
        updatedAt: 1,
        words,
      },
    ]);

    await vi.waitFor(async () => {
      expect(await guideStepOf({ draftId: "d7", prompt: words })).toMatchObject(
        { files: ["sort_downloads.py"], step: "table" },
      );
    });
  });

  it("says nothing of words the person took the quote off", async () => {
    await started();

    expect(
      await guideStepOf({ draftId: "d5", prompt: "Make the table." }),
    ).toBeUndefined();
  });
});
