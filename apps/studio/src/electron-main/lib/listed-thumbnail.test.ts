import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createThumbnailFromPath = vi.fn();
const paths = { userData: "", workspace: "" };

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  nativeImage: { createThumbnailFromPath },
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("./dataless", () => ({
  isDatalessAsync: () => Promise.resolve(false),
}));
vi.mock("./mac-native", () => ({
  fileIcon: vi.fn(),
  resolveAlias: () => Promise.resolve(undefined),
}));
vi.mock("./refused-files", () => ({
  isRefusedByName: () => false,
  isRefusedFile: () => Promise.resolve(false),
}));
vi.mock("./get-workspace-folder", () => ({
  getUserDataDir: () => paths.userData,
  getWorkspaceFolder: () => paths.workspace,
}));

const { fileThumbnail } = await import("./file-thumbnails");
const { listedThumbnail } = await import("./listed-thumbnail");

const DRAWN = {
  getSize: () => ({ height: 64, width: 64 }),
  isEmpty: () => false,
  toBitmap: () => Buffer.alloc(64 * 64 * 4, 0xff),
  toJPEG: () => Buffer.from("drawn"),
};

let home: string;
let deps: { dir: string };

/** A picture at `below` the home folder. */
async function pictureAt(...below: string[]) {
  const at = path.join(home, ...below);
  await fs.mkdir(path.dirname(at), { recursive: true });
  await fs.writeFile(at, "picture");
  return at;
}

describe.skipIf(process.platform === "win32")(
  "listedThumbnail on a Mac",
  () => {
    beforeEach(async () => {
      // Where it really is, since the system's temporary folder is a link.
      home = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "listed-thumbnail-")),
      );
      deps = { dir: path.join(home, "cache") };
      paths.userData = path.join(home, "Library/Application Support/App");
      paths.workspace = path.join(home, "Documents/Instrument");
      vi.spyOn(os, "homedir").mockReturnValue(home);
      vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
      createThumbnailFromPath.mockReset().mockResolvedValue(DRAWN);
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await fs.rm(home, { force: true, recursive: true });
    });

    it.each([
      ["a folder macOS guards", ["Desktop", "shot.png"]],
      ["one spelled in another case", ["downloads", "shot.png"]],
    ])(
      "reads nothing of a picture in %s until one is kept",
      async (_, below) => {
        const shot = await pictureAt(...below);
        const reads = [
          vi.spyOn(fs, "open"),
          vi.spyOn(fs, "readFile"),
          vi.spyOn(fs, "readdir"),
          vi.spyOn(fs, "realpath"),
        ];
        const { mtimeMs: modifiedAt } = await fs.stat(shot);
        expect(await listedThumbnail(shot, 64, "light", deps)).toBeNull();
        expect(createThumbnailFromPath).not.toHaveBeenCalled();
        expect(
          reads.flatMap((read) =>
            read.mock.calls.filter(
              ([at]) => at === shot || shot.startsWith(String(at)),
            ),
          ),
        ).toEqual([]);

        // Files drew it, for the person looking at its folder.
        await fileThumbnail(shot, 64, deps);
        expect(await listedThumbnail(shot, 64, "light", deps)).toMatchObject({
          drawn: { bytes: Buffer.from("drawn") },
          modifiedAt,
        });
      },
    );

    it.each([
      ["a cloud service's folder", ["Library", "CloudStorage", "Drive"]],
      ["a link to one", ["Drive"]],
    ])("never looks inside %s", async (_, folder) => {
      const real = await pictureAt("Library/CloudStorage/Drive", "shot.png");
      await fs.symlink(path.dirname(real), path.join(home, "Drive"));
      const shot = path.join(home, ...folder, "shot.png");
      const looks = [vi.spyOn(fs, "stat"), vi.spyOn(fs, "lstat")];
      expect(await listedThumbnail(shot, 64, "light", deps)).toBeNull();
      expect(
        looks.flatMap((look) => look.mock.calls.filter(([at]) => at === shot)),
      ).toEqual([]);
      expect(createThumbnailFromPath).not.toHaveBeenCalled();
    });

    it.each([
      ["a folder of the person's own", ["Festival", "poster.png"]],
      ["the open workspace, in Documents", ["Documents/Instrument", "map.png"]],
    ])("draws a picture in %s", async (_, below) => {
      const file = await pictureAt(...below);
      expect(
        (await listedThumbnail(file, 64, "light", deps))?.drawn.bytes,
      ).toEqual(Buffer.from("drawn"));
    });

    it("has nothing for a file that is gone", async () => {
      const gone = path.join(home, "Festival", "gone.png");
      expect(await listedThumbnail(gone, 64, "light", deps)).toBeNull();
    });
  },
);
