import { type PictureAsPng } from "@instrument-org/workspace/pictures";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const board = vi.hoisted(() => ({
  holds: {} as Record<string, Blob | string>,
}));
vi.mock("electron", () => ({
  clipboard: {
    read: async () => {
      const { holds } = board;
      return [
        {
          getType: async (type: string) => new Blob([holds[type] ?? ""]),
          types: Object.keys(holds),
        },
      ];
    },
    write: async ([item]: { formats: Record<string, Blob | string> }[]) => {
      board.holds = item?.formats ?? {};
    },
  },
  ClipboardItem: class {
    formats: Record<string, Blob | string>;
    constructor(formats: Record<string, Blob | string>) {
      this.formats = formats;
    }
  },
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ warn: vi.fn() }),
}));
const isDatalessAsync = vi.hoisted(() => vi.fn(async () => false));
vi.mock("./dataless", () => ({ isDatalessAsync }));
const pictureAsPng = vi.hoisted(() =>
  vi.fn<
    (file: string, options: { signal: AbortSignal }) => Promise<PictureAsPng>
  >(),
);
vi.mock("@instrument-org/workspace/pictures", () => ({ pictureAsPng }));

const { copyFilesToClipboard, isCutOnClipboard } = await import("./copy-files");

const pixels = async () => {
  const format = Object.keys(board.holds).find((type) =>
    /public\.png|image\/png/.test(type),
  );
  const held = format === undefined ? undefined : board.holds[format];
  return held instanceof Blob ? held.text() : held;
};

const { platform } = process;
const setPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, "platform", { value });

let dir: string;
beforeEach(async () => {
  // Only Linux copies no pixels, and CI runs there.
  setPlatform("darwin");
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "copy-files-"));
  board.holds = {};
  isDatalessAsync.mockReset().mockResolvedValue(false);
  pictureAsPng
    .mockReset()
    .mockResolvedValue({ png: Buffer.from("pixels"), state: "read" });
});
afterEach(async () => {
  setPlatform(platform);
  await fs.rm(dir, { force: true, recursive: true });
});

async function fileOf(name: string, bytes: Buffer | string = "bytes") {
  const file = path.join(dir, name);
  await fs.writeFile(file, bytes);
  return file;
}

it("copies a picture as its file at once, and its pixels join it", async () => {
  const copied = await copyFilesToClipboard([await fileOf("photo.heic")]);
  expect(board.holds["text/plain"]).toBe("photo.heic");
  expect(await pixels()).toBeUndefined();
  await copied.pixels;
  expect(await pixels()).toBe("pixels");
  expect(board.holds["text/plain"]).toBe("photo.heic");
});

it("leaves what was copied while a picture's pixels were read", async () => {
  let read: (picture: PictureAsPng) => void = () => undefined;
  pictureAsPng.mockReturnValueOnce(
    new Promise((resolve) => {
      read = resolve;
    }),
  );
  const copied = await copyFilesToClipboard([await fileOf("photo.png")]);
  await vi.waitFor(() => {
    expect(pictureAsPng).toHaveBeenCalled();
  });
  board.holds = { "text/plain": "copied in another app" };
  read({ png: Buffer.from("pixels"), state: "read" });
  await copied.pixels;
  expect(board.holds).toEqual({ "text/plain": "copied in another app" });
});

it("stops reading a picture's pixels at the next copy", async () => {
  pictureAsPng.mockReturnValueOnce(new Promise(() => undefined));
  await copyFilesToClipboard([await fileOf("photo.png")]);
  await vi.waitFor(() => {
    expect(pictureAsPng).toHaveBeenCalled();
  });
  await copyFilesToClipboard([await fileOf("notes.txt")]);
  expect(pictureAsPng.mock.calls[0]?.[1].signal.aborted).toBe(true);
});

const animatedWebp = Buffer.concat([
  Buffer.from("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0", "latin1"),
  Buffer.from([0x02, 0, 0, 0]),
]);

it.each([
  ["a GIF", "spin.gif", "GIF89a"],
  ["a GIF under another name", "spin.png", "GIF89a"],
  ["an animated WebP", "spin.webp", animatedWebp],
  ["an animated PNG", "spin.png", "\u0089PNG....IHDR....acTL....IDAT"],
  ["an animated AVIF", "spin.avif", "....ftypavis"],
  ["an SVG", "logo.svg", "<svg/>"],
  ["a document", "plan.pdf", "%PDF"],
])("copies %s as its file alone", async (_what, name, bytes) => {
  const copied = await copyFilesToClipboard([
    await fileOf(
      name,
      typeof bytes === "string" ? Buffer.from(bytes, "latin1") : bytes,
    ),
  ]);
  await copied.pixels;
  expect(board.holds["text/plain"]).toBe(name);
  expect(pictureAsPng).not.toHaveBeenCalled();
});

it("copies a picture as its file alone on Linux", async () => {
  setPlatform("linux");
  const copied = await copyFilesToClipboard([await fileOf("photo.heic")]);
  await copied.pixels;
  expect(board.holds["text/uri-list"]).toMatch(/photo\.heic$/);
  expect(await pixels()).toBeUndefined();
});

it("does not open a picture that would have to download for its pixels", async () => {
  isDatalessAsync.mockResolvedValue(true);
  const photo = await fileOf("photo.png");
  // Reading any of it, its first bytes too, has the service download it all.
  const open = vi.spyOn(fs, "open");
  const copied = await copyFilesToClipboard([photo]);
  await copied.pixels;
  expect(isDatalessAsync).toHaveBeenCalledWith(photo);
  expect(open).not.toHaveBeenCalled();
  expect(pictureAsPng).not.toHaveBeenCalled();
  open.mockRestore();
});

it("knows a cut until anything is copied after it, the same file included", async () => {
  const file = await fileOf("notes.txt");
  await copyFilesToClipboard([file], { isCut: true });
  expect(await isCutOnClipboard()).toBe(true);
  await copyFilesToClipboard([file]);
  expect(await isCutOnClipboard()).toBe(false);
  await copyFilesToClipboard([file], { isCut: true });
  board.holds = { "text/plain": "copied in another app" };
  expect(await isCutOnClipboard()).toBe(false);
});
