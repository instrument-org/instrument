import { type ExecFileOptions } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createThumbnailFromPath = vi.fn();
const pictureAsPng = vi.fn();
const renderPicture = vi.fn();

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
    createThumbnailFromPath,
  },
}));

vi.mock("@instrument-org/workspace/pictures", () => ({ pictureAsPng }));
vi.mock("./rendered-pictures", () => ({ renderPicture }));
const isDatalessAsync = vi.fn((_file: string) => Promise.resolve(false));
vi.mock("./dataless", () => ({ isDatalessAsync }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));

// The videos' ffmpeg is a script here, which every system runs through Node.
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFile: (
      file: string,
      args: string[],
      ...rest: [ExecFileOptions, () => void]
    ) =>
      file.endsWith(".mjs")
        ? real.execFile(process.execPath, [file, ...args], ...rest)
        : real.execFile(file, args, ...rest),
  };
});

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
  pictureAsPng.mockReset().mockResolvedValue({ state: "unreadable" });
  renderPicture.mockReset();
  isDatalessAsync.mockReset().mockResolvedValue(false);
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

  // Folders only macOS has, told by its own paths.
  it
    .skipIf(process.platform === "win32")
    .each(["Containers/com.example.shots/Data/tmp", "Group Containers/group"])(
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
    await fs.writeFile(photo, "");
    createThumbnailFromPath.mockResolvedValue(picture("photo", SQUARE, true));
    const drawn = await fileThumbnail(photo, 512, { dir });
    expect(drawn?.bytes.toString()).toBe("jpeg photo");
  });

  it.each([
    [true, "jpg", "jpeg photo"],
    [false, "png", "photo"],
  ] as const)(
    "keeps a picture that is opaque: %s as %s",
    async (opaque, format, bytes) => {
      const photo = path.join(root, "photo.png");
      await fs.writeFile(photo, "");
      createThumbnailFromPath.mockResolvedValue(
        picture("photo", SQUARE, opaque),
      );
      pictureAsPng.mockResolvedValue({
        png: Buffer.from("photo"),
        state: "read",
      });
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
    await fs.writeFile(photo, "");
    createThumbnailFromPath.mockResolvedValue(picture("photo"));
    pictureAsPng.mockResolvedValue({
      png: Buffer.from("photo"),
      state: "read",
    });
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

  it("scales a picture itself where the system drew its stock icon", async () => {
    const photo = path.join(root, "large.png");
    await fs.writeFile(photo, "");
    createThumbnailFromPath.mockResolvedValue(picture("stock icon"));
    pictureAsPng.mockResolvedValue({
      png: Buffer.from("scaled photo"),
      state: "read",
    });
    const drawn = await fileThumbnail(photo, 1024, { dir });
    expect(drawn?.bytes.toString()).toBe("scaled photo");
    expect(pictureAsPng).toHaveBeenCalledWith(photo, { longest: 2048 });
  });

  it("asks for a smaller picture of a Photoshop file the system drew its stock icon for", async () => {
    const design = path.join(root, "design.psd");
    await fs.writeFile(design, "");
    createThumbnailFromPath.mockImplementation(
      (_file: string, { width }: { width: number }) =>
        Promise.resolve(
          width > 900 ? picture("stock icon") : picture("design", SQUARE, true),
        ),
    );
    const drawn = await fileThumbnail(design, 1024, { dir });
    expect(drawn?.bytes.toString()).toBe("jpeg design");
  });

  it("asks again for a picture that could not be read this once", async () => {
    const photo = path.join(root, "photo.heic");
    await fs.writeFile(photo, "");
    createThumbnailFromPath.mockRejectedValue(new Error("no picture"));
    pictureAsPng.mockResolvedValueOnce({ state: "unavailable" });
    await expect(fileThumbnail(photo, 64, { dir })).rejects.toThrow();
    pictureAsPng.mockResolvedValueOnce({
      png: Buffer.from("scaled photo"),
      state: "read",
    });
    const drawn = await fileThumbnail(photo, 64, { dir });
    expect(drawn?.bytes.toString()).toBe("scaled photo");
  });

  describe("a video", () => {
    let video: string;
    let ffmpeg: string;
    let asked: string;

    beforeEach(async () => {
      video = path.join(root, "clip.mp4");
      await fs.writeFile(video, "");
      asked = path.join(root, "ffmpeg-args");
      ffmpeg = path.join(root, "ffmpeg.mjs");
      // Writes its arguments down and a frame out, or fails for the clip
      // named "broken", or hangs on the one named "slow" while `busy` is there.
      await fs.writeFile(
        ffmpeg,
        `import fs from "node:fs";
         const args = process.argv.slice(2).join(" ");
         fs.appendFileSync(${JSON.stringify(asked)}, args + "\\n");
         if (args.includes("broken")) {
           process.exit(1);
         } else if (args.includes("slow") && fs.existsSync(${JSON.stringify(path.join(root, "busy"))})) {
           setTimeout(() => {}, 30_000);
         } else {
           process.stdout.write("frame");
         }`,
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
    isDatalessAsync.mockResolvedValue(true);
    expect(
      await fileThumbnail(video, 64, { dir, ffmpeg: "ffmpeg" }),
    ).toBeNull();
    expect(createThumbnailFromPath).not.toHaveBeenCalled();
    expect(await fs.readdir(dir).catch(() => [])).toEqual([]);

    isDatalessAsync.mockResolvedValue(false);
    createThumbnailFromPath.mockResolvedValue(picture("frame", SQUARE, true));
    expect(
      await fileThumbnail(video, 64, { dir, ffmpeg: "ffmpeg" }),
    ).not.toBeNull();
  });
});
