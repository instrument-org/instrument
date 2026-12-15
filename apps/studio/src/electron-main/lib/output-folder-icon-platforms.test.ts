import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const execute = vi.hoisted(() =>
  vi.fn<
    (...args: unknown[]) => Promise<{ stderr: string; stdout: string }> & {
      child?: { stdin: { end: (chunk: string) => void } };
    }
  >(),
);
const stdin = vi.hoisted(() => vi.fn<(chunk: string) => void>());
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: execute }) };
});
vi.mock("../../../resources/instrument-folder-windows.ico?asset", async () => {
  const { fileURLToPath } = await import("node:url");
  return {
    default: fileURLToPath(
      new URL(
        "../../../resources/instrument-folder-windows.ico",
        import.meta.url,
      ),
    ),
  };
});

import { ensureOutputFolderIcon } from "./output-folder-icon";
import { applyLinuxFolderIcon } from "./output-folder-icon-linux";
import { applyWindowsFolderIcon } from "./output-folder-icon-windows";
import {
  windowsPowerShell,
  windowsSystemProgram,
} from "./windows-system-program";

let folder: string;
beforeEach(async () => {
  folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "instrument-icon-platform-"),
  );
  stdin.mockReset();
  execute.mockReset().mockImplementation(() =>
    Object.assign(Promise.resolve({ stderr: "", stdout: "" }), {
      child: { stdin: { end: stdin } },
    }),
  );
});
afterEach(async () => {
  await fs.rm(folder, { force: true, recursive: true });
});

it("writes a Unicode Windows customization and sets Shell attributes", async () => {
  await applyWindowsFolderIcon(folder);
  const ini = await fs.readFile(path.join(folder, "desktop.ini"));
  expect(ini.toString("utf16le")).toBe(
    "\uFEFF[.ShellClassInfo]\r\nIconFile=.instrument-folder.ico\r\nIconIndex=0\r\n",
  );
  expect(
    execute.mock.calls.slice(0, 3).map(([file, args]) => [file, args]),
  ).toEqual([
    [
      windowsSystemProgram("attrib"),
      ["+h", path.join(folder, ".instrument-folder.ico")],
    ],
    [
      windowsSystemProgram("attrib"),
      ["+h", "+s", path.join(folder, "desktop.ini")],
    ],
    [windowsSystemProgram("attrib"), ["+r", folder]],
  ]);
  const icon = await fs.readFile(path.join(folder, ".instrument-folder.ico"));
  expect(icon.readUInt16LE(2)).toBe(1);
  expect(icon.readUInt16LE(4)).toBe(6);
  await applyWindowsFolderIcon(folder);
  expect(await fs.readFile(path.join(folder, "desktop.ini"))).toEqual(ini);
});

// The refresh script on PowerShell's command line holds the thread that
// spawns it, the app's main thread, while Windows looks the command line over:
// a third of a second, 1.7 s at a cold launch.
it("hands the Shell refresh to PowerShell on stdin rather than its command line", async () => {
  await applyWindowsFolderIcon(folder);
  expect(execute.mock.calls[3]?.slice(0, 2)).toEqual([
    windowsPowerShell(),
    ["-NoProfile", "-NonInteractive", "-Command", "-"],
  ]);
  expect(stdin).toHaveBeenCalledWith(expect.stringContaining("SHChangeNotify"));
});

it("preserves preexisting Windows customization", async () => {
  const file = path.join(folder, "desktop.ini");
  const custom = "[.ShellClassInfo]\r\nIconResource=personal.ico,0\r\n";
  await fs.writeFile(file, custom);
  await applyWindowsFolderIcon(folder);
  expect(await fs.readFile(file, "utf8")).toBe(custom);
  expect(await fs.readdir(folder)).toEqual(["desktop.ini"]);
  expect(execute).not.toHaveBeenCalled();
});

it("does not overwrite an unrelated file occupying the Windows asset path", async () => {
  const icon = path.join(folder, ".instrument-folder.ico");
  await fs.writeFile(icon, "personal");
  await applyWindowsFolderIcon(folder);
  expect(await fs.readFile(icon, "utf8")).toBe("personal");
  expect(execute).not.toHaveBeenCalled();
});

it("writes KDE metadata and a GIO file URI for the same SVG", async () => {
  await applyLinuxFolderIcon(folder);
  expect(await fs.readFile(path.join(folder, ".directory"), "utf8")).toBe(
    "[Desktop Entry]\nIcon=./.instrument-folder.svg\n",
  );
  expect(execute).toHaveBeenLastCalledWith(
    "gio",
    [
      "set",
      "-t",
      "string",
      folder,
      "metadata::custom-icon",
      pathToFileURL(path.join(folder, ".instrument-folder.svg")).href,
    ],
    { timeout: 5000 },
  );
});

it.each([
  "metadata::custom-icon: file:///personal.svg",
  "metadata::custom-icon-name: folder-red",
])("preserves GIO customization: %s", async (attribute) => {
  execute.mockResolvedValue({
    stderr: "",
    stdout: `attributes:\n  ${attribute}\n`,
  });
  await applyLinuxFolderIcon(folder);
  expect(await fs.readdir(folder)).toEqual([]);
  expect(execute).toHaveBeenCalledTimes(1);
});

it("preserves preexisting KDE settings", async () => {
  await fs.writeFile(
    path.join(folder, ".directory"),
    "[Desktop Entry]\nIcon=folder-red\n",
  );
  await applyLinuxFolderIcon(folder);
  expect(await fs.readdir(folder)).toEqual([".directory"]);
  expect(execute).not.toHaveBeenCalled();
});

it("supports KDE without GIO installed", async () => {
  execute.mockRejectedValue(new Error("gio not installed"));
  await applyLinuxFolderIcon(folder);
  expect(await fs.readdir(folder)).toEqual([
    ".directory",
    ".instrument-folder.svg",
  ]);
});

it("supports KDE where GIO cannot set metadata", async () => {
  execute
    .mockResolvedValueOnce({ stderr: "", stdout: "attributes:\n" })
    .mockRejectedValueOnce(
      Object.assign(new Error("Command failed: gio set"), {
        stderr: "gio: Setting attribute metadata::custom-icon not supported\n",
      }),
    );
  await applyLinuxFolderIcon(folder);
  expect(await fs.readdir(folder)).toEqual([
    ".directory",
    ".instrument-folder.svg",
  ]);
});

it("does not rewrite GIO metadata that already points to the app's icon", async () => {
  await applyLinuxFolderIcon(folder);
  execute.mockClear().mockResolvedValue({
    stderr: "",
    stdout: `metadata::custom-icon: ${pathToFileURL(path.join(folder, ".instrument-folder.svg")).href}`,
  });
  await applyLinuxFolderIcon(folder);
  expect(execute).toHaveBeenCalledTimes(1);
});

// macOS holds the read of a folder in Documents while its own prompt for
// Documents waits, so the read's timeout is that prompt going unanswered.
it.runIf(process.platform === "darwin")(
  "skips the Mac icon when reading the folder runs out of time",
  async () => {
    vi.spyOn(os, "homedir").mockReturnValue(folder);
    const documents = path.join(folder, "Documents", "Instrument");
    await fs.mkdir(documents, { recursive: true });
    execute.mockRejectedValue(
      Object.assign(new Error("Command failed: /usr/bin/xattr"), {
        killed: true,
        signal: "SIGTERM",
      }),
    );
    await expect(ensureOutputFolderIcon(documents)).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  },
);
