import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { writeRuntimeFile } from "../capabilities/runtime-file";
import { downloadPinned } from "../pinned-download";
import { runtimeLayout } from "../runtime-dir";
import { getWorkspaceConfig } from "../workspace-config";
import {
  type DarklineArtifact,
  darklineArtifact,
  darklineDownloadUrls,
  DARKLINE_VERSION,
} from "./manifest";

/** A Darkline `darkline` can run. */
export type DarklineInstall = { program: string; version: string };

export type DarklineFailure = { reason: string };

/** What an install says as it goes, a line at a time. */
export type InstallProgress = (line: string) => void;

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

function programName(platform: NodeJS.Platform = process.platform) {
  return platform === "win32" ? "darkline.exe" : "darkline";
}

function darklineRoot(): string {
  return runtimeLayout(getWorkspaceConfig().runtimeDir).darkline;
}

function programPath(version = DARKLINE_VERSION): string {
  return path.join(darklineRoot(), version, programName());
}

/** The pinned version, when it is installed. */
export function downloadedDarkline(): DarklineInstall | undefined {
  const program = programPath();
  return existsSync(program)
    ? { program, version: DARKLINE_VERSION }
    : undefined;
}

let installing: Promise<DarklineFailure | DarklineInstall> | undefined;

/**
 * The pinned Darkline, downloaded now when it is not installed. A failure
 * (offline, say) is tried again by the next call.
 */
export async function ensureDarkline(
  progress: InstallProgress = () => undefined,
): Promise<DarklineFailure | DarklineInstall> {
  const installed = downloadedDarkline();
  if (installed) {
    return installed;
  }
  const artifact = darklineArtifact();
  if (!artifact) {
    return {
      reason: `Darkline is not built for ${process.platform} on ${process.arch}`,
    };
  }
  installing ??= installArtifact({
    artifact,
    program: programPath(),
    progress,
    urls: darklineDownloadUrls(artifact),
  })
    .then(async (program) => {
      await removeOtherVersions(darklineRoot());
      return { program, version: DARKLINE_VERSION };
    })
    .catch((error: unknown) => ({
      reason: error instanceof Error ? error.message : String(error),
    }))
    .finally(() => {
      installing = undefined;
    });
  return installing;
}

/**
 * Downloads the artifact from the first of `urls` that serves it, and puts
 * the program at `program`. The program is written beside it and renamed
 * into place, so a file at `program` is always whole, and two processes
 * installing at once each put the same bytes there.
 */
export async function installArtifact({
  artifact,
  program,
  progress,
  urls,
}: {
  artifact: DarklineArtifact;
  program: string;
  progress: InstallProgress;
  urls: readonly string[];
}): Promise<string> {
  const megabytes = Math.round(artifact.bytes / 1e6);
  progress(
    `Downloading Darkline ${DARKLINE_VERSION} (${megabytes} MB), once for this computer…`,
  );
  // In the system's temporary folder, which clears what a process that
  // ended leaves there; the version's folder is made only for a download
  // that is the pinned artifact.
  const download = path.join(
    os.tmpdir(),
    `instrument-darkline-${process.pid}-${randomUUID()}`,
  );
  let bytes: Buffer | undefined;
  try {
    await downloadPinned({
      file: download,
      sha256: artifact.sha256,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      urls,
    });
    const downloaded = await fs.readFile(download);
    bytes = artifact.packed
      ? fileFromTarGz(downloaded, path.basename(program))
      : downloaded;
  } finally {
    await fs.rm(download, { force: true });
  }
  if (!bytes) {
    throw new Error(`the archive has no ${path.basename(program)} in it`);
  }
  await fs.mkdir(path.dirname(program), { recursive: true });
  const staging = `${program}.${process.pid}-${randomUUID()}`;
  try {
    await fs.writeFile(staging, bytes, { mode: 0o755 });
    await fs.rename(staging, program);
  } finally {
    await fs.rm(staging, { force: true });
  }
  progress(`Installed Darkline ${DARKLINE_VERSION}.`);
  return program;
}

/**
 * The bytes of the regular file named `name` (at any depth) in a gzipped
 * tar, reading the ustar headers: a 512-byte block per entry, its name in
 * the first 100 bytes and the `prefix` field, its size in octal.
 */
export function fileFromTarGz(
  archive: Buffer,
  name: string,
): Buffer | undefined {
  const tar = gunzipSync(archive);
  const text = (from: number, to: number, block: number) =>
    tar
      .subarray(block + from, block + to)
      .toString("utf8")
      .replace(/\0.*$/s, "");
  for (let block = 0; block + 512 <= tar.length;) {
    const entry = text(0, 100, block);
    if (entry === "") {
      return undefined;
    }
    const size = Number.parseInt(text(124, 136, block).trim() || "0", 8);
    const type = text(156, 157, block);
    const prefix = text(345, 500, block);
    const full = prefix ? `${prefix}/${entry}` : entry;
    const start = block + 512;
    if ((type === "" || type === "0") && path.posix.basename(full) === name) {
      return tar.subarray(start, start + size);
    }
    block = start + Math.ceil(size / 512) * 512;
  }
  return undefined;
}

/** Every version but the pinned one. */
async function removeOtherVersions(root: string) {
  for (const entry of await fs.readdir(root).catch(() => [])) {
    if (/^\d+(\.\d+)+$/.test(entry) && entry !== DARKLINE_VERSION) {
      await fs
        .rm(path.join(root, entry), { force: true, recursive: true })
        .catch(() => undefined);
    }
  }
}

/** A path as a single-quoted `sh` word. */
function shQuote(text: string) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/**
 * The `darkline` every program the app starts finds first on its PATH, so a
 * script calls the installed one by name.
 */
export function darklineWrapper(
  program: string,
  platform: NodeJS.Platform = process.platform,
): { content: string; name: string } {
  return platform === "win32"
    ? {
        content: `@"${program.replaceAll("%", "%%")}" %*\r\n`,
        name: "darkline.cmd",
      }
    : {
        content: `#!/bin/sh\nexec ${shQuote(program)} "$@"\n`,
        name: "darkline",
      };
}

/** Writes the `darkline` wrapper into the runtime folder's `bin/`. */
export async function linkDarkline(install: DarklineInstall): Promise<void> {
  const { content, name } = darklineWrapper(install.program);
  await writeRuntimeFile(
    path.join(runtimeLayout(getWorkspaceConfig().runtimeDir).bin, name),
    content,
    0o755,
  );
}

/**
 * At launch: the wrapper again where Darkline is installed, since the app
 * makes its `bin/` links anew whenever they change.
 */
export async function linkDarklineIfInstalled(): Promise<void> {
  const install = downloadedDarkline();
  if (install) {
    await linkDarkline(install);
  }
}
