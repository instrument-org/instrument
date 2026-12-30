import { app } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { COMPUTER_FILE_REFUSAL_HEADER } from "@/shared/computer-file-refusal";
import { CLOUD_SERVICE_HEADER, ICLOUD_FILE_HEADER } from "@/shared/icloud-file";

import {
  computerFileBase,
  handleComputerFileRequest,
  hostPathOfComputerFileUrl,
} from "./computer-files";
import { fileThumbnail } from "./file-thumbnails";
import { isDatalessAsync } from "./dataless";
import { iCloudFileState } from "./icloud-file";
import { listedThumbnail } from "./listed-thumbnail";
import { resolveAlias } from "./mac-native";
import { pictureSize } from "./picture-size";

vi.mock("./listed-thumbnail", () => ({ listedThumbnail: vi.fn() }));
vi.mock("./mac-native", () => ({
  resolveAlias: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("./dataless", () => ({
  isDatalessAsync: vi.fn(() => Promise.resolve(false)),
}));
vi.mock(import("./picture-size"), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, pictureSize: vi.fn(original.pictureSize) };
});
vi.mock("./icloud-file", () => ({
  iCloudFileState: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock(import("./file-thumbnails"), async (importOriginal) => ({
  ...(await importOriginal()),
  fileThumbnail: vi.fn(),
  fileThumbnailDeps: () => ({ dir: "" }),
}));

/** What the agent made in a chat's work folder, from the test's folder. */
const WORK_IMAGE =
  "home/.instrument/work/workspace-x/2026-10-01-chat/dog/dog.png";

let folder: string;
let file: string;
let mtimeMs: number;
/** This computer's folder, Electron's userData. */
let computerDir: string;

const urlFor = (hostPath: string, query = "") =>
  `${computerFileBase()}${hostPath.split("/").map(encodeURIComponent).join("/")}${query}`;

const request = (url: string, init?: RequestInit) =>
  handleComputerFileRequest(new Request(url, init));

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "computer-files-"));
  file = path.join(folder, "notes.txt");
  await fs.writeFile(file, "hello, computer");
  await fs.mkdir(path.join(folder, ".instrument"));
  await fs.writeFile(path.join(folder, ".instrument", "chat.db"), "secret");
  const stats = await fs.stat(file);
  mtimeMs = stats.mtimeMs;

  // The home folder the chats' work folders are in, `.instrument/work/`.
  vi.stubEnv("INSTRUMENT_DATA_HOME", path.join(folder, "home"));
  await fs.mkdir(path.dirname(path.join(folder, WORK_IMAGE)), {
    recursive: true,
  });
  await fs.writeFile(path.join(folder, WORK_IMAGE), "an image");

  computerDir = path.join(folder, "user-data");
  vi.spyOn(app, "getPath").mockImplementation((name) =>
    name === "userData" ? computerDir : "/mock/path",
  );
  const machineFiles = {
    attachment: "workspace/.instrument/chats/2026-10-01-chat/attachments/a.png",
    "browser-cookies": "machine/default/browser/app-session/Cookies",
    "chat-db": "workspace/.instrument/chats/2026-10-01-chat/chat.db",
    keys: "machine/default/keys/providers.json",
    note: "workspace/Reports/notes.md",
  };
  for (const relative of Object.values(machineFiles)) {
    await fs.mkdir(path.dirname(path.join(computerDir, relative)), {
      recursive: true,
    });
    await fs.writeFile(path.join(computerDir, relative), relative);
  }
  await fs.symlink(
    path.join(computerDir, machineFiles.keys),
    path.join(folder, "leads-to-keys.json"),
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(folder, { force: true, recursive: true });
});

describe("handleComputerFileRequest", () => {
  it("serves a file by its host path, immutable when the version names its mtime", async () => {
    const response = await request(urlFor(file, `?version=${mtimeMs}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^text\/plain/);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("hello, computer");
  });

  // On a Mac or Linux a backslash is a character a name can hold.
  it.skipIf(process.platform === "win32")(
    "serves a file whose name holds a backslash",
    async () => {
      const named = path.join(folder, "a\\b.html");
      await fs.writeFile(named, "<p>a or b</p>");
      const response = await request(urlFor(named));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("<p>a or b</p>");
    },
  );

  it.each([
    ["the person's own file", "workspace/Reports/notes.md"],
    [
      "what a chat was sent, in the workspace's .instrument/",
      "workspace/.instrument/chats/2026-10-01-chat/attachments/a.png",
    ],
  ])(
    "serves %s in a workspace this computer's folder keeps",
    async (_name, relative) => {
      const response = await request(urlFor(path.join(computerDir, relative)));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(relative);
    },
  );

  // The installed app keeps work folders in `~/.instrument`, whose name is
  // also the one a workspace's records are kept under.
  it("serves what the agent made in a chat's work folder", async () => {
    const response = await request(urlFor(path.join(folder, WORK_IMAGE)));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("an image");
  });

  it("serves a picture the window can't draw as a PNG, and refuses what is none", async () => {
    const scan = path.join(folder, "scan.bmp");
    // One blue pixel.
    await fs.writeFile(
      scan,
      Buffer.from(
        "424d3a000000000000003600000028000000010000000100000001001800" +
          "0000000004000000130b0000130b00000000000000000000ff000000",
        "hex",
      ),
    );
    const response = await request(urlFor(scan, "?as=png"));
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(
      Buffer.from(await response.arrayBuffer()).toString("latin1", 1, 4),
    ).toBe("PNG");
    expect((await request(urlFor(file, "?as=png"))).status).toBe(415);
  });

  it("does not let an unversioned read be kept", async () => {
    const response = await request(urlFor(file));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([
    [true, "jpg", "public, max-age=31536000, immutable", "image/jpeg"],
    [false, "png", "no-store", "image/png"],
  ] as const)(
    "answers a versioned thumbnail drawn complete: %s as %s with %s",
    async (complete, format, cacheControl, contentType) => {
      vi.mocked(fileThumbnail).mockResolvedValueOnce({
        bytes: Buffer.from("picture"),
        complete,
        format,
      });
      const response = await request(
        urlFor(file, `?thumbnail=512&version=${mtimeMs}`),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe(cacheControl);
      expect(response.headers.get("Content-Type")).toBe(contentType);
    },
  );

  it.each([
    [
      "naming its mtime",
      () => `&version=${mtimeMs}`,
      "public, max-age=31536000, immutable",
    ],
    ["naming none", () => "", "no-cache"],
  ])(
    "draws a listed file's thumbnail without following where it leads, %s",
    async (_, version, cacheControl) => {
      vi.mocked(listedThumbnail).mockResolvedValueOnce({
        drawn: { bytes: Buffer.from("small"), complete: true, format: "jpg" },
        modifiedAt: mtimeMs,
      });
      vi.mocked(resolveAlias).mockClear();
      const response = await request(
        urlFor(file, `?thumbnail=64&listed${version()}`),
      );
      expect(await response.text()).toBe("small");
      expect(response.headers.get("Cache-Control")).toBe(cacheControl);
      expect(resolveAlias).not.toHaveBeenCalled();
    },
  );

  it("answers a listed file with no picture to show as one there is none of", async () => {
    vi.mocked(listedThumbnail).mockResolvedValueOnce(null);
    const response = await request(urlFor(file, "?thumbnail=64&listed"));
    expect(response.status).toBe(404);
  });

  it("answers a range with the slice and the whole's size", async () => {
    const response = await request(urlFor(file), {
      headers: { Range: "bytes=0-4" },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 0-4/15");
    expect(await response.text()).toBe("hello");
  });

  it("answers HEAD with the length and no body", async () => {
    const response = await request(urlFor(file), { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("15");
    expect(await response.text()).toBe("");
  });

  it("says a missing file a cloud service syncs may still be on its way, and from which", async () => {
    vi.mocked(iCloudFileState).mockResolvedValueOnce({
      service: "dropbox",
      state: "waiting",
    });
    const response = await request(urlFor(path.join(folder, "coming.txt")), {
      method: "HEAD",
    });
    expect(response.status).toBe(404);
    expect(response.headers.get(ICLOUD_FILE_HEADER)).toBe("waiting");
    expect(response.headers.get(CLOUD_SERVICE_HEADER)).toBe("dropbox");
  });

  it("says a file kept by name only is downloading, and lets no one keep that", async () => {
    vi.mocked(iCloudFileState).mockResolvedValueOnce({
      service: "icloud-drive",
      state: "downloading",
    });
    const response = await request(urlFor(file, `?version=${mtimeMs}`), {
      method: "HEAD",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get(ICLOUD_FILE_HEADER)).toBe("downloading");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("leaves the head of a file kept by name only unread, however large", async () => {
    vi.mocked(isDatalessAsync).mockResolvedValue(true);
    vi.mocked(pictureSize).mockClear();
    const response = await request(urlFor(file), { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(pictureSize).not.toHaveBeenCalled();
    vi.mocked(isDatalessAsync).mockResolvedValue(false);
    await request(urlFor(file), { method: "HEAD" });
    expect(pictureSize).toHaveBeenCalled();
  });

  it("answers a folder named like a file as there, not gone", async () => {
    const bundle = path.join(folder, "Notes.app");
    await fs.mkdir(bundle);
    const response = await request(urlFor(bundle), { method: "HEAD" });
    expect(response.status).toBe(409);
  });

  it.each([
    [
      "a wrong token",
      () => urlFor(file).replace(/computer-[a-f0-9]+/, "computer-0"),
    ],
    ["a missing file", () => urlFor(path.join(folder, "gone.txt"))],
    [
      "the private directory",
      () => urlFor(path.join(folder, ".instrument", "chat.db")),
    ],
    [
      "the private directory in another case",
      () => urlFor(path.join(folder, ".INSTRUMENT", "chat.db")),
    ],
    [
      "a chat's database beside what it was sent",
      () =>
        urlFor(
          path.join(
            computerDir,
            "workspace",
            ".instrument",
            "chats",
            "2026-10-01-chat",
            "chat.db",
          ),
        ),
    ],
    // A literal `..` never reaches the handler: URL parsing collapses it, so
    // the request names whatever the collapsed path is. The encoded spelling
    // survives parsing and is the one the decode has to catch.
    [
      "a percent-encoded traversal",
      () => `${computerFileBase()}${folder}/%2E%2E/notes.txt`,
    ],
  ])("refuses %s", async (_name, url) => {
    const response = await request(url());
    expect(response.status).toBe(404);
  });

  // The disk's root on a Mac or Linux, which is a folder; nothing on Windows.
  it("refuses an empty path", async () => {
    const response = await request(`${computerFileBase()}/`);
    expect(response.ok).toBe(false);
  });

  // This computer's folder carries no private segment in its names. Its files are
  // forbidden rather than missing, in an answer the renderer may read, so a
  // file tab can say why it shows nothing.
  it.each([
    [
      "a workspace's keys",
      () =>
        urlFor(
          path.join(
            computerDir,
            "machine",
            "default",
            "keys",
            "providers.json",
          ),
        ),
    ],
    [
      "a browser profile's cookies",
      () =>
        urlFor(
          path.join(
            computerDir,
            "machine",
            "default",
            "browser",
            "app-session",
            "Cookies",
          ),
        ),
    ],
    [
      "this computer's folder in another case",
      () =>
        urlFor(
          path.join(
            computerDir,
            "MACHINE",
            "default",
            "keys",
            "providers.json",
          ),
        ),
    ],
    [
      "a symlink into this computer's folder",
      () => urlFor(path.join(folder, "leads-to-keys.json")),
    ],
  ])("forbids %s", async (_name, url) => {
    const response = await request(url());
    expect(response.status).toBe(403);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("");
  });

  // chmod takes no reading away on Windows, and root reads past it.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "says the account refused a file it can't read, instead of failing mid-answer",
    async () => {
      const locked = path.join(folder, "locked.txt");
      await fs.writeFile(locked, "theirs");
      await fs.chmod(locked, 0o000);
      try {
        const response = await request(urlFor(locked));
        expect(response.status).toBe(403);
        expect(response.headers.get(COMPUTER_FILE_REFUSAL_HEADER)).toBe(
          "account",
        );
      } finally {
        await fs.chmod(locked, 0o644);
      }
    },
  );

  it("refuses every method but GET and HEAD", async () => {
    const response = await request(urlFor(file), { method: "POST" });
    expect(response.status).toBe(404);
  });
});

describe("hostPathOfComputerFileUrl", () => {
  it("decodes each segment once", () => {
    const url = new URL(urlFor(path.join(folder, "Smith, John #2.pdf")));
    expect(hostPathOfComputerFileUrl(url)).toBe(
      path.join(folder, "Smith, John #2.pdf"),
    );
  });

  // A backslash separates names in a Windows path, and in every path on
  // Windows, so there `..\` climbs out of the folder before it.
  it.each([
    ["a Windows path", "/C:/Users/sam/Documents/..%5C..%5Ckey.txt", path.win32],
    ["a rooted path on Windows", "/Users/sam/..%5C..%5Ckey.txt", path.win32],
  ])("refuses a backslash traversal in %s", (_name, pathname, hostPaths) => {
    const url = new URL(`${computerFileBase()}${pathname}`);
    expect(
      hostPathOfComputerFileUrl(url, undefined, hostPaths),
    ).toBeUndefined();
  });

  it.skipIf(process.platform !== "win32")(
    "keeps a drive letter as the first segment",
    () => {
      const url = new URL(`${computerFileBase()}/C%3A/Users/sam/notes.txt`);
      expect(hostPathOfComputerFileUrl(url)).toBe("C:\\Users\\sam\\notes.txt");
    },
  );
});

/**
 * The token is what keeps the channel the person's, and it rests on two facts
 * that are true only by absence: no frame in the app's own session grants
 * content it did not write an origin, and the preload bridge that hands the
 * renderer the token loads in the top frame alone. Either one flipped for an
 * unrelated reason hands the token to agent HTML with nothing else failing,
 * so they are pinned here, beside the channel they protect.
 */
describe("what the token rests on", () => {
  const studioSrc = path.resolve(import.meta.dirname, "../..");

  it("no frame in the renderer grants embedded content an origin", async () => {
    const offenders = await filesMatching(
      path.join(studioSrc, "client"),
      /allow-same-origin/,
    );
    expect(offenders).toEqual([]);
  });

  it("no window loads the preload bridge into sub-frames", async () => {
    const offenders = await filesMatching(
      path.join(studioSrc, "electron-main"),
      // A page's popup loads the guest preload in every frame, as a tab's
      // page does, which has no bridge in it.
      /nodeIntegrationInSubFrames\s*:\s*true(?!,\s*preload: GUEST_PRELOAD)/,
    );
    expect(offenders).toEqual([]);
  });

  /** Source files under a tree, minus tests, whose text matches. */
  async function filesMatching(root: string, pattern: RegExp) {
    const entries = await fs.readdir(root, {
      recursive: true,
      withFileTypes: true,
    });
    const offenders: string[] = [];
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        !/\.tsx?$/.test(entry.name) ||
        /\.test\.tsx?$/.test(entry.name)
      ) {
        continue;
      }
      const filePath = path.join(entry.parentPath, entry.name);
      const source = await fs.readFile(filePath, "utf8");
      if (pattern.test(source)) {
        offenders.push(path.relative(studioSrc, filePath));
      }
    }
    return offenders;
  }
});
