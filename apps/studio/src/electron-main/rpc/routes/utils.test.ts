import { type InitialRPCContext } from "@/electron-main/rpc/context";
import { call } from "@orpc/server";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { utils } from "./utils";

const writeText = vi.hoisted(() => vi.fn<(text: string) => Promise<void>>());
vi.mock("electron", () => ({
  app: { getPath: () => tmpdir(), on: () => undefined },
  BrowserWindow: class {},
  clipboard: { writeText },
}));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
// The browser and the windows, which Copy reaches neither of.
vi.mock("electron-chrome-extensions", () => ({}));
vi.mock("@/electron-main/browser-view/manager", () => ({}));
vi.mock("@/electron-main/windows/app-window", () => ({}));
const downloadToRead = vi.hoisted(() =>
  vi.fn<(file: string) => Promise<boolean>>(),
);
vi.mock(import("@/electron-main/lib/cloud-download"), async (load) => ({
  ...(await load()),
  downloadToRead,
}));

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "utils-route-"));
});
afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

it("copies the text of a file only in iCloud once it has downloaded", async () => {
  const file = path.join(dir, "plan.md");
  await fs.writeFile(file, "");
  downloadToRead.mockImplementationOnce(async () => {
    await fs.writeFile(file, "the plan");
    return true;
  });
  await call(
    utils.copyFileToClipboard,
    { filePath: file, isImage: false },
    { context: {} as InitialRPCContext },
  );
  expect(writeText).toHaveBeenCalledWith("the plan");
});
