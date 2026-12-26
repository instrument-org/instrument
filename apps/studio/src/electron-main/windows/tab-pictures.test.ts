import { type WebContents } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

let folder = "";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "tab-pictures-"));

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceBrowserDir: () => folder,
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  createScopedLogger: () => ({ info: () => undefined }),
}));

// A 2x frame per capture, each settled by the test: measured and cut in the
// window's points, and in plain pixels once resized. Its JPEG names where it
// was cut and how wide it was made.
const frames = vi.hoisted(() => [] as ((name: string) => void)[]);
vi.mock("@/electron-main/browser-view/capture-frame", () => ({
  captureFrame: (
    _: unknown,
    { rect = { width: 400 } }: { rect?: { width: number } },
  ) =>
    new Promise((resolve) => {
      frames.push((name) => {
        const image = (
          said: string,
          width: number,
          scale: number,
        ): unknown => ({
          crop: (cut: {
            height: number;
            width: number;
            x: number;
            y: number;
          }) =>
            image(
              `${said} ${cut.x},${cut.y} ${cut.width}x${cut.height}`,
              cut.width,
              scale,
            ),
          getScaleFactors: () => [scale],
          getSize: () => ({ width }),
          resize: (to: { width: number }) =>
            image(`${said} at ${to.width}`, to.width, 1),
          toJPEG: () => Buffer.from(said),
        });
        resolve(image(name, rect.width, 2));
      });
    }),
}));

// The addresses of pictures the windows were told to let go of.
const told = vi.hoisted(() => [] as string[]);
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (_: string, { urls }: { urls: string[] }) => told.push(...urls),
  },
}));
// The address every guest is at.
const guest = vi.hoisted(() => ({ url: "" }));
vi.mock("electron", () => ({
  webContents: {
    fromId: () => ({
      getType: () => "webview",
      getURL: () => guest.url,
      isDestroyed: () => false,
    }),
  },
}));

/** The store and what takes its pictures, as a launch has them. */
const load = async () => {
  vi.resetModules();
  return {
    ...(await import("./tab-pictures")),
    ...(await import("./take-pictures")),
  };
};
// Only what the module asks of a contents before the capture, which is mocked.
const contents = { isDestroyed: () => false } as unknown as WebContents;
const rect = { height: 400, width: 800, x: 300, y: 10 };
const a = { key: "group:a", pages: [] as string[], rect, shows: "one" };
type Pictures = Awaited<ReturnType<typeof load>>;
/** Asks for pictures, has their frame come, and keeps them. */
const taken = async (
  pictures: Pictures,
  asked: Parameters<Pictures["takeWindowPictures"]>[1],
  before?: () => Promise<void>,
) => {
  const taking = pictures.takeWindowPictures(contents, asked);
  await before?.();
  frames.at(-1)?.("frame");
  return pictures.keepWindowPictures((await taking) ?? -1);
};
/** What each picture kept shows, read from the file its address names. */
const shown = (kept: { url?: string }[]) =>
  kept.map(({ url }) =>
    fs
      .readFileSync(
        path.join(folder, "tab-pictures", url?.split("/").at(-1) ?? ""),
      )
      .toString(),
  );
const onDisk = () => fs.readdirSync(path.join(folder, "tab-pictures"));

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(root, "each-"));
  frames.length = 0;
  told.length = 0;
});
afterAll(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

describe("tab pictures", () => {
  it("cuts each part from one frame, no wider than the pixels it has", async () => {
    const pictures = await load();
    const kept = await taken(pictures, [
      a,
      {
        key: "tab:b",
        pages: [],
        rect: { height: 500, width: 200, x: 700, y: 110 },
        shows: "two",
      },
    ]);
    expect(frames).toHaveLength(1);
    expect(shown(kept)).toEqual([
      "frame 0,0 800x400 at 1280",
      "frame 400,100 200x400 at 400",
    ]);
  });

  it("keeps none of what the window did not ask to keep", async () => {
    const pictures = await load();
    const taking = pictures.takeWindowPictures(contents, [a]);
    frames[0]?.("frame");
    await taking;
    expect(await pictures.readPictures([{ key: a.key, shows: "one" }])).toEqual(
      [],
    );
  });

  it("comes back after a quit, only of what it shows", async () => {
    const [kept] = await taken(await load(), [a]);
    const second = await load();
    expect(await second.readPictures([{ key: a.key, shows: "one" }])).toEqual([
      kept,
    ]);
    expect(await second.readPictures([{ key: a.key, shows: "other" }])).toEqual(
      [],
    );
  });

  it("keeps one file per key, a replaced one served a minute longer", async () => {
    const pictures = await load();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      await taken(pictures, [{ ...a, shows: "one" }]);
      await taken(pictures, [{ ...a, shows: "two" }]);
      expect(onDisk()).toHaveLength(2);
      vi.advanceTimersByTime(60_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => {
      expect(onDisk()).toHaveLength(1);
    });
  });

  it.each(["forget", "clear"] as const)(
    "keeps nothing of a picture on its way when asked to %s it",
    async (how) => {
      const pictures = await load();
      const kept = await taken(pictures, [a], () =>
        how === "forget"
          ? pictures.forgetPictures([a.key])
          : pictures.clearPictures(),
      );
      expect(kept).toEqual([]);
      expect(onDisk()).toEqual([]);
      expect(await taken(pictures, [a])).toHaveLength(1);
    },
  );

  it("tells the windows what it threw away, a replaced picture still on disk included", async () => {
    const pictures = await load();
    const [older] = await taken(pictures, [a]);
    const [newer] = await taken(pictures, [{ ...a, shows: "two" }]);
    await taken(pictures, [{ ...a, key: "group:b" }]);
    await pictures.forgetPictures([a.key]);
    expect(told.toSorted()).toEqual([older?.url, newer?.url].toSorted());
    expect(onDisk()).toHaveLength(1);
  });

  describe("of a site whose data is deleted", () => {
    const of = (key: string, pages: string[]) => ({ ...a, key, pages });
    const MANY = Array.from(
      { length: 40 },
      (_, at) => `https://site${at}.example/`,
    );
    const left = async (pictures: Pictures, keys: string[]) =>
      (
        await pictures.readPictures(keys.map((key) => ({ key, shows: "one" })))
      ).map(({ key }) => key);

    it("go from tabs on any of its hosts and groups with it in them, after a restart too", async () => {
      const asked = [
        of("tab:host", ["https://bank.example/"]),
        of("tab:subdomain", ["https://my.bank.example:8443/account?id=1"]),
        of("group:both", [
          "https://news.example/",
          "https://www.bank.example/",
        ]),
        of("group:many", MANY),
        of("tab:other", ["https://news.example/bank.example"]),
        of("tab:chat", []),
      ];
      await taken(await load(), asked);
      const pictures = await load();
      await pictures.forgetSitePictures("bank.example");
      expect(
        await left(
          pictures,
          asked.map(({ key }) => key),
        ),
      ).toEqual(["tab:other", "tab:chat"]);
      expect(onDisk()).toHaveLength(2);
      expect(told).toHaveLength(4);
    });

    it("are not kept when they were on their way, from the window or a page out of sight", async () => {
      const pictures = await load();
      guest.url = "https://my.bank.example/";
      const page = pictures.takePagePicture({
        key: "page:b",
        webContentsId: 1,
      });
      const [pageFrame] = frames.splice(0);
      const kept = await taken(
        pictures,
        [
          of("group:both", ["https://bank.example/"]),
          of("tab:other", ["https://news.example/"]),
        ],
        () => pictures.forgetSitePictures("bank.example"),
      );
      pageFrame?.("page");
      expect(await page).toBeNull();
      expect(kept.map(({ key }) => key)).toEqual(["tab:other"]);
      expect(onDisk()).toHaveLength(1);
    });
  });

  it("deletes the pictures earlier builds kept, which do not say their sites", async () => {
    for (const name of ["hover-pictures", "page-thumbnails"]) {
      fs.mkdirSync(path.join(folder, name));
      fs.writeFileSync(path.join(folder, name, "aa.bb.1.jpg"), "old");
    }
    const { readPictures } = await load();
    expect(await readPictures([a])).toEqual([]);
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("never names an address or a site in a file's name", async () => {
    await taken(await load(), [
      {
        ...a,
        pages: ["https://my.bank.example/"],
        shows: "https://my.bank.example/",
      },
    ]);
    expect(onDisk().join()).not.toMatch(/bank|example/);
  });

  it("throws away every picture but those asked to keep", async () => {
    const pictures = await load();
    await taken(pictures, [a, { ...a, key: "group:b" }]);
    await pictures.keepOnlyPictures(["group:b"]);
    expect(
      (
        await pictures.readPictures([
          { key: "group:a", shows: "one" },
          { key: "group:b", shows: "one" },
        ])
      ).map(({ key }) => key),
    ).toEqual(["group:b"]);
  });

  it("serves the bytes of a kept picture by its address's name, and of nothing else", async () => {
    const pictures = await load();
    const [kept] = await taken(pictures, [a]);
    const name = kept?.url?.split("/").at(-1) ?? "";
    expect(kept?.url).toMatch(/^[a-z-]+:\/\/tab-picture\/[^/]+$/);
    expect((await pictures.pictureBytes(name))?.toString()).toBe(
      "frame 0,0 800x400 at 1280",
    );
    fs.writeFileSync(path.join(folder, "secret.jpg"), "secret");
    expect(await pictures.pictureBytes("../secret.jpg")).toBeUndefined();
  });
});
