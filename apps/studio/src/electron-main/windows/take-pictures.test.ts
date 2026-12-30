import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { forgetPictures, readPictures } from "./tab-pictures";
import { takePagePicture } from "./take-pictures";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "take-pictures-"));

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceBrowserDir: () => folder,
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  createScopedLogger: () => ({ info: () => undefined }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: () => undefined },
}));

// A frame per capture, each settled by the test: a picture whose JPEG names
// it, or a failure.
const frames = vi.hoisted(
  () =>
    [] as {
      fail: (error: Error) => void;
      show: (name: string) => void;
    }[],
);
vi.mock("@/electron-main/browser-view/capture-frame", () => ({
  captureFrame: () =>
    new Promise((resolve, reject) => {
      frames.push({
        fail: reject,
        show: (name) => {
          const image = {
            resize: () => image,
            toJPEG: () => Buffer.from(name),
          };
          resolve(image);
        },
      });
    }),
}));
vi.mock("@/electron-main/browser-view/guest-registry", () => ({
  guests: { get: () => ({ role: "webview" }) },
  isTabGuest: () => true,
}));
// The address the guest is at, moved by the test.
const guest = vi.hoisted(() => ({ url: "https://one.example/" }));
vi.mock("electron", () => ({
  webContents: {
    fromId: () => ({
      getURL: () => guest.url,
      isDestroyed: () => false,
    }),
  },
}));

const ONE = "https://one.example/";
const files = () => fs.readdirSync(path.join(folder, "tab-pictures"));
/** What is in the picture kept under a key, of the page at the guest's first address. */
const kept = async (key: string) => {
  const [picture] = await readPictures([{ key, shows: ONE }]);
  return picture
    ? fs.readFileSync(
        path.join(folder, "tab-pictures", path.basename(picture.url)),
        "utf8",
      )
    : null;
};

afterAll(() => {
  fs.rmSync(folder, { force: true, recursive: true });
});

describe("takePagePicture", () => {
  it("keeps an older picture that was taken when a newer one fails", async () => {
    const older = takePagePicture({ key: "tab_a", webContentsId: 1 });
    const newer = takePagePicture({ key: "tab_a", webContentsId: 1 });
    const [first, second] = frames.splice(0);
    second?.fail(new Error("No frame within 3000ms"));
    first?.show("older");
    await expect(newer).resolves.toBeNull();
    await expect(older).resolves.toMatchObject({ shows: ONE });
    expect(await kept("tab_a")).toBe("older");
  });

  it("never replaces a newer picture with an older one finishing late", async () => {
    const older = takePagePicture({ key: "tab_b", webContentsId: 1 });
    const newer = takePagePicture({ key: "tab_b", webContentsId: 1 });
    const [first, second] = frames.splice(0);
    second?.show("newer");
    await expect(newer).resolves.toMatchObject({ shows: ONE });
    first?.show("older");
    await expect(older).resolves.toBeNull();
    expect(await kept("tab_b")).toBe("newer");
  });

  it("keeps nothing of a picture that finishes after its tab closed", async () => {
    const taking = takePagePicture({ key: "tab_c", webContentsId: 1 });
    const [frame] = frames.splice(0);
    await forgetPictures(["tab_c"]);
    frame?.show("closed");
    await expect(taking).resolves.toBeNull();
    expect(await kept("tab_c")).toBeNull();
  });

  it("keeps nothing of a picture taken while the page moved to another address", async () => {
    const taking = takePagePicture({ key: "tab_e", webContentsId: 1 });
    const [frame] = frames.splice(0);
    guest.url = "https://two.example/";
    frame?.show("between");
    await expect(taking).resolves.toBeNull();
    expect(await kept("tab_e")).toBeNull();
    guest.url = "https://one.example/";
  });

  it("leaves the newer picture on disk when two finish one after the other", async () => {
    const older = takePagePicture({ key: "tab_d", webContentsId: 1 });
    const newer = takePagePicture({ key: "tab_d", webContentsId: 1 });
    const [first, second] = frames.splice(0);
    first?.show("older");
    second?.show("newer");
    await Promise.all([older, newer]);
    expect(await kept("tab_d")).toBe("newer");
    expect(files().filter((each) => each.endsWith(".partial"))).toEqual([]);
  });
});
