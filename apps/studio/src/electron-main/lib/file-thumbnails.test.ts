import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createThumbnailFromPath = vi.fn();
const createFromPath = vi.fn();
const renderPicture = vi.fn();
const renderViewerPicture = vi.fn();

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  nativeImage: {
    createFromBitmap: (
      bitmap: Buffer,
      size: { height: number; width: number },
    ) =>
      picture(
        // The picture at the top, white carried on beneath it.
        `${bitmap[0] === 0 && bitmap.at(-1) === 0xff ? "page" : "?"} ${size.width}x${size.height}`,
        size,
      ),
    createFromBuffer: (png: Buffer) => picture(png.toString()),
    createFromPath,
    createThumbnailFromPath,
  },
}));

vi.mock("./rendered-pictures", () => ({ renderPicture, renderViewerPicture }));
const isDataless = vi.fn((_file: string) => false);
vi.mock("./dataless", () => ({ isDataless }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));

const { fileThumbnail, pruneThumbnails } = await import("./file-thumbnails");

interface Picture {
  getScaleFactors: () => number[];
  getSize: () => { height: number; width: number };
  isEmpty: () => boolean;
  resize: (size: { height: number; width: number }) => Picture;
  toBitmap: () => Buffer;
  toJPEG: () => Buffer;
  toPNG: () => Buffer;
}

const SQUARE = { height: 100, width: 100 };

/** The head of a PNG 100px square, as much of one as its size is read from. */
const PNG_HEAD = Buffer.from(
  "89504e470d0a1a0a0000000d494844520000006400000064",
  "hex",
);

function picture(bytes: string, size = SQUARE, opaque = false): Picture {
  return {
    getScaleFactors: () => [2],
    getSize: () => size,
    isEmpty: () => false,
    resize: (to) => picture(`${bytes} ${to.width}x${to.height}`, to, opaque),
    // Dark and see-through, so the white a page is carried on in tells apart
    // from it; every byte full where it is opaque.
    toBitmap: () =>
      Buffer.alloc(size.width * size.height * 4, opaque ? 0xff : 0),
    toJPEG: () => Buffer.from(`jpeg ${bytes}`),
    toPNG: () => Buffer.from(bytes),
  };
}

let root: string;
let file: string;
let dir: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "file-thumbnails-"));
  file = path.join(root, "notes.rtf");
  dir = path.join(root, "cache");
  await fs.writeFile(file, "# Notes");
  createThumbnailFromPath.mockReset();
  createFromPath.mockReset();
  createFromPath.mockReturnValue({ isEmpty: () => true });
  renderPicture.mockReset();
  isDataless.mockReset().mockReturnValue(false);
  renderViewerPicture.mockReset();
  vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { force: true, recursive: true });
});

describe("fileThumbnail", () => {
  it("draws a file once and reads it from disk after that", async () => {
    createThumbnailFromPath.mockResolvedValue(picture("first"));
    const first = await fileThumbnail(file, 512, { dir });
    const second = await fileThumbnail(file, 512, { dir });
    expect([first?.bytes.toString(), second?.bytes.toString()]).toEqual([
      "page 100x128",
      "page 100x128",
    ]);
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(1);
  });

  it.each(["Containers/com.example.shots/Data/tmp", "Group Containers/group"])(
    "asks for no picture of a file in another app's %s",
    async (folder) => {
      const shot = path.join(root, "Library", folder, "shot.png");
      await fs.mkdir(path.dirname(shot), { recursive: true });
      await fs.writeFile(shot, "");
      createThumbnailFromPath.mockResolvedValue(picture("shot"));
      expect(await fileThumbnail(shot, 512, { dir })).toBeNull();
      expect(createThumbnailFromPath).not.toHaveBeenCalled();
    },
  );

  it("draws a file again once it has been written", async () => {
    createThumbnailFromPath.mockResolvedValueOnce(picture("before"));
    await fileThumbnail(file, 512, { dir });
    await fs.utimes(file, new Date(), new Date(Date.now() + 5000));
    createThumbnailFromPath.mockResolvedValueOnce(picture("after"));
    const redrawn = await fileThumbnail(file, 512, { dir });
    expect(redrawn?.bytes.toString()).toBe("page 100x128");
  });

  it("keeps a picture in its own shape", async () => {
    const photo = path.join(root, "photo.png");
    await fs.writeFile(photo, PNG_HEAD);
    createThumbnailFromPath.mockResolvedValue(picture("photo"));
    const drawn = await fileThumbnail(photo, 512, { dir });
    expect(drawn?.bytes.toString()).toBe("photo");
  });

  it.each([
    [true, "jpg", "jpeg photo"],
    [false, "png", "photo"],
  ] as const)(
    "keeps a picture that is opaque: %s as %s",
    async (opaque, format, bytes) => {
      const photo = path.join(root, "photo.png");
      await fs.writeFile(photo, PNG_HEAD);
      createThumbnailFromPath.mockResolvedValue(
        picture("photo", SQUARE, opaque),
      );
      const drawn = await fileThumbnail(photo, 512, { dir });
      const kept = await fileThumbnail(photo, 512, { dir });
      expect(
        [drawn, kept].map(
          (each) => each && [each.format, each.bytes.toString()],
        ),
      ).toEqual([
        [format, bytes],
        [format, bytes],
      ]);
      expect(createThumbnailFromPath).toHaveBeenCalledTimes(1);
    },
  );

  it("remembers a file the system has no picture of", async () => {
    createThumbnailFromPath.mockRejectedValue(new Error("no thumbnail"));
    expect(await fileThumbnail(file, 64, { dir })).toBeNull();
    expect(await fileThumbnail(file, 64, { dir })).toBeNull();
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(1);
  });

  it("shares one drawing between asks that arrive together", async () => {
    createThumbnailFromPath.mockResolvedValue(picture("shared"));
    await Promise.all([
      fileThumbnail(file, 512, { dir }),
      fileThumbnail(file, 512, { dir }),
    ]);
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(1);
  });

  it("draws a page once, at the largest size, and scales the others from it", async () => {
    const page = path.join(root, "page.html");
    await fs.writeFile(page, "<p>hi</p>");
    renderPicture.mockResolvedValue({
      complete: true,
      image: picture("page", { height: 1024, width: 798 }),
    });
    const [large, small] = await Promise.all([
      fileThumbnail(page, 1024, { dir }),
      fileThumbnail(page, 64, { dir }),
    ]);
    expect([large?.bytes.toString(), small?.bytes.toString()]).toEqual([
      "page",
      "page 50x64",
    ]);
    expect(renderPicture).toHaveBeenCalledTimes(1);
    expect(createThumbnailFromPath).not.toHaveBeenCalled();
  });

  it("draws a file through the viewer turned on for it, again when the viewer changes", async () => {
    const art = path.join(root, "lantern.px");
    await fs.writeFile(art, "px");
    renderViewerPicture.mockResolvedValue({
      complete: true,
      image: picture("art", { height: 1024, width: 1024 }),
    });
    const viewer = { entry: "index.html", id: "pixquare", version: 1 };
    const viewerFor = () => Promise.resolve(viewer);
    const first = await fileThumbnail(art, 512, { dir, viewerFor });
    const kept = await fileThumbnail(art, 512, { dir, viewerFor });
    viewer.version = 2;
    await fileThumbnail(art, 512, { dir, viewerFor });
    expect(first && { byViewer: first.byViewer, png: first.bytes.toString() })
      .toMatchInlineSnapshot(`
        {
          "byViewer": true,
          "png": "art 512x512",
        }
      `);
    expect(kept?.bytes.toString()).toBe("art 512x512");
    expect(renderViewerPicture).toHaveBeenCalledTimes(2);
    expect(renderPicture).not.toHaveBeenCalled();
  });

  it("leaves a file to the system when its viewer fails, and does not mark it as having no picture", async () => {
    const art = path.join(root, "lantern.px");
    await fs.writeFile(art, "px");
    renderViewerPicture.mockRejectedValue(new Error("did not draw"));
    const viewerFor = () =>
      Promise.resolve({ entry: "index.html", id: "pixquare", version: 1 });
    expect(await fileThumbnail(art, 512, { dir, viewerFor })).toBeNull();
    expect(await fileThumbnail(art, 512, { dir, viewerFor })).toBeNull();
    expect(renderViewerPicture).toHaveBeenCalledTimes(2);
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(2);
  });

  it("leaves a file its viewer fails on with no picture when the viewer has an icon", async () => {
    const art = path.join(root, "lantern.px");
    await fs.writeFile(art, "px");
    renderViewerPicture.mockRejectedValue(new Error("did not draw"));
    const viewerFor = () =>
      Promise.resolve({
        entry: "index.html",
        icon: "icon.svg",
        id: "pixquare",
        version: 1,
      });
    expect(await fileThumbnail(art, 512, { dir, viewerFor })).toBeNull();
    expect(createThumbnailFromPath).not.toHaveBeenCalled();
  });

  it("draws a page again when it was photographed before it loaded", async () => {
    const page = path.join(root, "page.html");
    await fs.writeFile(page, "<p>hi</p>");
    renderPicture.mockResolvedValue({
      complete: false,
      image: picture("partial", { height: 1024, width: 798 }),
    });
    await fileThumbnail(page, 512, { dir });
    await fileThumbnail(page, 1024, { dir });
    expect(renderPicture).toHaveBeenCalledTimes(2);
  });

  it("draws a page again at the same size when it was photographed before it loaded", async () => {
    const page = path.join(root, "page.html");
    await fs.writeFile(page, "<p>hi</p>");
    renderPicture
      .mockResolvedValueOnce({
        complete: false,
        image: picture("partial", { height: 1024, width: 798 }),
      })
      .mockResolvedValueOnce({
        complete: true,
        image: picture("whole", { height: 1024, width: 798 }),
      });
    const first = await fileThumbnail(page, 512, { dir });
    const second = await fileThumbnail(page, 512, { dir });
    expect(
      [first, second].map(
        (each) =>
          each && { complete: each.complete, png: each.bytes.toString() },
      ),
    ).toEqual([
      { complete: false, png: "partial 399x512" },
      { complete: true, png: "whole 399x512" },
    ]);
    expect(renderPicture).toHaveBeenCalledTimes(2);
  });

  it("draws the newest ask first once every turn is taken", async () => {
    const names = ["a", "b", "c", "d", "older", "newer"];
    const files = await Promise.all(
      names.map(async (name) => {
        const each = path.join(root, `${name}.rtf`);
        await fs.writeFile(each, name);
        return each;
      }),
    );
    const drawnOrder: string[] = [];
    const held: (() => void)[] = [];
    createThumbnailFromPath.mockImplementation(async (asked: string) => {
      drawnOrder.push(path.basename(asked, ".rtf"));
      if (held.length < 4) {
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return picture(asked);
    });
    const asks = files
      .slice(0, 4)
      .map((each) => fileThumbnail(each, 64, { dir }));
    await vi.waitFor(
      () => {
        expect(held).toHaveLength(4);
      },
      { interval: 1 },
    );
    // One after the other, each in line before the next is asked for: an ask
    // looks in the store before it waits for a turn.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    for (const each of files.slice(4)) {
      asks.push(fileThumbnail(each, 64, { dir }));
      await settle();
    }
    for (const release of held) release();
    await Promise.all(asks);
    expect(drawnOrder.slice(4)).toEqual(["newer", "older"]);
  });

  it("tries a page again that drew nothing once, rather than remembering it has no picture", async () => {
    const page = path.join(root, "page.html");
    await fs.writeFile(page, "<p>hi</p>");
    renderPicture
      .mockRejectedValueOnce(new Error("load ran out of time"))
      .mockResolvedValueOnce({
        complete: true,
        image: picture("page", { height: 1024, width: 798 }),
      });
    createThumbnailFromPath.mockRejectedValue(new Error("no thumbnail"));
    expect(await fileThumbnail(page, 512, { dir })).toBeNull();
    expect((await fileThumbnail(page, 512, { dir }))?.bytes.toString()).toBe(
      "page 399x512",
    );
  });

  it("leaves a file the app cannot draw to the system", async () => {
    const code = path.join(root, "main.ts");
    await fs.writeFile(code, "export {};");
    renderPicture.mockRejectedValue(new Error("no window"));
    createThumbnailFromPath.mockResolvedValue(picture("system"));
    const drawn = await fileThumbnail(code, 512, { dir });
    expect(drawn?.bytes.toString()).toBe("system");
  });

  it("has no picture of a broken PNG, which the system draws as its stock icon", async () => {
    const broken = path.join(root, "broken.png");
    await fs.writeFile(broken, "not a picture");
    createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
    expect(await fileThumbnail(broken, 64, { dir })).toBeNull();
  });

  it("scales a kept picture down where only a kept one may be shown", async () => {
    const photo = path.join(root, "photo.png");
    await fs.writeFile(photo, PNG_HEAD);
    createThumbnailFromPath.mockResolvedValue(picture("photo"));
    const small = () =>
      fileThumbnail(photo, 64, { dir }, "light", { keptOnly: true });
    expect(await small()).toBeNull();
    // Files draws a tile of it, and the small one is asked for meanwhile.
    const [, whileDrawing] = await Promise.all([
      fileThumbnail(photo, 512, { dir }),
      small(),
    ]);
    expect(whileDrawing?.bytes.toString()).toBe("photo 64x64");
    expect((await small())?.bytes.toString()).toBe("photo 64x64");
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(1);
  });

  it("scales a JPEG itself where the system drew its stock icon", async () => {
    const photo = path.join(root, "large.jpg");
    await fs.writeFile(photo, "");
    createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
    createFromPath.mockReturnValue(
      picture("photo", { height: 2000, width: 4000 }, true),
    );
    const drawn = await fileThumbnail(photo, 1024, { dir });
    expect(drawn?.bytes.toString()).toBe("jpeg photo 1024x512");
  });

  describe("a video", () => {
    let video: string;
    let ffmpeg: string;
    let asked: string;

    beforeEach(async () => {
      video = path.join(root, "clip.mp4");
      await fs.writeFile(video, "");
      asked = path.join(root, "ffmpeg-args");
      ffmpeg = path.join(root, "ffmpeg");
      // Writes its arguments down and a frame out, or fails for the clip
      // named "broken".
      await fs.writeFile(
        ffmpeg,
        `#!/bin/sh\necho "$@" >> "${asked}"\ncase "$*" in *broken*) exit 1;; *slow*) [ -e "${root}/busy" ] && exec sleep 30;; esac\nprintf frame\n`,
        { mode: 0o755 },
      );
    });

    it("takes a frame with ffmpeg where the system drew its stock icon", async () => {
      createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
      const drawn = await fileThumbnail(video, 512, { dir, ffmpeg });
      expect(drawn?.bytes.toString()).toBe("frame");
      const args = await fs.readFile(asked, "utf8");
      expect(args).toContain("-ss 1 -i");
      expect(args).toContain("scale='min(iw,1024)':'min(ih,1024)'");
    });

    it("keeps a frame the system drew", async () => {
      createThumbnailFromPath.mockResolvedValue(
        picture("system frame", SQUARE, true),
      );
      const drawn = await fileThumbnail(video, 512, { dir, ffmpeg });
      expect(drawn?.bytes.toString()).toBe("jpeg system frame");
      await expect(fs.stat(asked)).rejects.toThrow();
    });

    it("shows the stock icon and takes the frame next time where ffmpeg ran out of time", async () => {
      const slow = path.join(root, "slow.mp4");
      const busy = path.join(root, "busy");
      await fs.writeFile(slow, "");
      await fs.writeFile(busy, "");
      createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
      const during = await fileThumbnail(slow, 512, {
        dir,
        ffmpeg,
        frameTimeoutMs: 50,
      });
      expect(during?.bytes.toString()).toBe("stock icon");
      await fs.rm(busy);
      const after = await fileThumbnail(slow, 512, { dir, ffmpeg });
      expect(after?.bytes.toString()).toBe("frame");
    });

    it("keeps the stock icon where ffmpeg takes no frame either", async () => {
      const broken = path.join(root, "broken.mp4");
      await fs.writeFile(broken, "");
      createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
      const drawn = await fileThumbnail(broken, 512, { dir, ffmpeg });
      expect(drawn?.bytes.toString()).toBe("stock icon");
      // A second in, then the first frame.
      expect((await fs.readFile(asked, "utf8")).split("\n")).toHaveLength(3);
    });
  });
});

describe("pruneThumbnails", () => {
  const KEEP = { bytes: 1000, count: 10, ms: 60_000 };

  /** A thumbnail of `bytes`, drawn `agoMs` ago. */
  async function drawn(name: string, bytes: number, agoMs = 0) {
    const at = new Date(Date.now() - agoMs);
    await fs.writeFile(path.join(dir, name), Buffer.alloc(bytes, 0));
    await fs.utimes(path.join(dir, name), at, at);
  }

  async function left() {
    return (await fs.readdir(dir)).sort();
  }

  beforeEach(async () => {
    await fs.mkdir(dir, { recursive: true });
  });

  it("keeps what is inside the keep", async () => {
    await drawn("a.png", 100, 1000);
    await drawn("b.png", 100);
    await pruneThumbnails(dir, KEEP);
    expect(await left()).toEqual(["a.png", "b.png"]);
  });

  it("lets go of one drawn longer ago than the age", async () => {
    await drawn("old.png", 10, 90_000);
    await drawn("new.png", 10, 1000);
    await pruneThumbnails(dir, KEEP);
    expect(await left()).toEqual(["new.png"]);
  });

  it("lets the oldest go past the count", async () => {
    for (let index = 0; index < 12; index += 1) {
      await drawn(`${index}.png`, 10, (12 - index) * 1000);
    }
    await pruneThumbnails(dir, KEEP);
    expect(await left()).toEqual([
      "10.png",
      "11.png",
      "2.png",
      "3.png",
      "4.png",
      "5.png",
      "6.png",
      "7.png",
      "8.png",
      "9.png",
    ]);
  });

  it("lets the oldest go past the size, with room still inside the count", async () => {
    await drawn("big-old.png", 600, 3000);
    await drawn("big-new.png", 600, 1000);
    await pruneThumbnails(dir, KEEP);
    expect(await left()).toEqual(["big-new.png"]);
  });

  it("says so rather than throwing when it cannot read the folder", async () => {
    await expect(
      pruneThumbnails(path.join(root, "never-drawn"), KEEP),
    ).resolves.toBeUndefined();
  });
});

describe("a file a cloud service keeps by name only", () => {
  it("is never drawn or marked as having no picture, so it is drawn once it is here", async () => {
    const video = path.join(root, "film.mov");
    await fs.writeFile(video, "frames");
    isDataless.mockReturnValue(true);
    expect(
      await fileThumbnail(video, 64, { dir, ffmpeg: "ffmpeg" }),
    ).toBeNull();
    expect(createThumbnailFromPath).not.toHaveBeenCalled();
    expect(await fs.readdir(dir).catch(() => [])).toEqual([]);

    isDataless.mockReturnValue(false);
    createThumbnailFromPath.mockResolvedValue(picture("frame", SQUARE, true));
    expect(
      await fileThumbnail(video, 64, { dir, ffmpeg: "ffmpeg" }),
    ).not.toBeNull();
  });
});
