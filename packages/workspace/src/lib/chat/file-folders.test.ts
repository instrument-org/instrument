import path from "node:path";
import { describe, expect, it } from "vitest";

import { foldersOfFiles } from "./file-folders";

const isHome = (dir: string) => dir === "/home/sam" || dir === "C:\\Users\\Sam";

function spellings(folders: ReturnType<typeof foldersOfFiles>) {
  return Object.fromEntries(
    [...folders].map(([file, folder]) => [file, folder.path]),
  );
}

function posix(...paths: string[]) {
  return spellings(
    foldersOfFiles(
      paths.map((each) => ({ hostPath: each, path: each })),
      isHome,
      path.posix,
    ),
  );
}

describe("foldersOfFiles", () => {
  it("groups by the outermost folder with a file straight in it", () => {
    expect(
      posix(
        "/home/sam/Garden/plan.md",
        "/home/sam/Garden/photos/north.png",
        "/home/sam/Garden/photos/south.png",
      ),
    ).toEqual({
      "/home/sam/Garden/photos/north.png": "/home/sam/Garden/",
      "/home/sam/Garden/photos/south.png": "/home/sam/Garden/",
      "/home/sam/Garden/plan.md": "/home/sam/Garden/",
    });
  });

  it("leaves out a folder with one file, one named alike, and a general one", () => {
    expect(
      posix(
        "/home/sam/a.md",
        "/home/sam/b.md",
        "/home/sam/Garden/plan.md",
        "/home/sam/Garden 2/plan.md",
      ),
    ).toEqual({});
  });

  it("puts a folder that was itself handed over under its own spelling", () => {
    expect(
      posix(
        "/home/sam/Garden/",
        "/home/sam/Garden/photos/north.png",
        "/home/sam/Garden/photos/south.png",
      ),
    ).toMatchObject({ "/home/sam/Garden/": "/home/sam/Garden/" });
  });

  it("spells the folder as the chat does, where the disk has another path", () => {
    expect(
      Object.fromEntries(
        foldersOfFiles(
          [
            {
              hostPath: "C:\\Users\\Sam\\work\\seeds\\a.md",
              path: "seeds/a.md",
            },
            {
              hostPath: "C:\\Users\\Sam\\work\\seeds\\b.md",
              path: "seeds/b.md",
            },
            { hostPath: null, path: "/Users/other/seeds/c.md" },
          ],
          isHome,
          path.win32,
        ),
      ),
    ).toEqual({
      "seeds/a.md": { hostPath: "C:\\Users\\Sam\\work\\seeds", path: "seeds/" },
      "seeds/b.md": { hostPath: "C:\\Users\\Sam\\work\\seeds", path: "seeds/" },
    });
  });
});
