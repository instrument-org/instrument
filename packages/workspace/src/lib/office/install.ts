import { execa } from "execa";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { inheritedEnv } from "../native-env";
import { programEnv, programSearchPath } from "../program-search-path";
import {
  appNativeReach,
  launchNative,
  wrapNativeCommand,
} from "../native-sandbox";
import { runtimeLayout } from "../runtime-dir";
import { workspacePlaces } from "../workspace-places";
import { windowsSystemProgram } from "../windows-system-program";
import { downloadPinned } from "../pinned-download";
import {
  atLeastPinnedMajor,
  type OfficeArtifact,
  officeArtifact,
  OFFICE_VERSION,
  originalUrl,
  repackUrl,
} from "./manifest";
import {
  profileKeepsSettings,
  profileUrl,
  writeProfileTemplate,
} from "./profile";
import {
  filesUnder,
  findSoffice,
  macProgramsProblem,
  macSignatureProblem,
  unpackDebTarball,
  unpackDmg,
  unpackMsi,
  unpackRepack,
} from "./unpack";

/** A LibreOffice `office` can run. */
export type OfficeInstall = {
  /** The profile each call copies (`freshProfile`). */
  profileTemplate: string;
  soffice: string;
  /** Downloaded by the app, or the person's own. */
  source: "downloaded" | "own";
  version: string;
};

/** Written into a version's folder before it is renamed into place. */
const INSTALL_RECORD = "instrument-office.json";

const InstallRecordSchema = z.object({
  /** `soffice`, relative to the version's folder. */
  soffice: z.string(),
  version: z.string(),
});

const LOCK_FILE = "install.lock";
const PROFILE_FOLDER = "profile";
/** Starts the name of a checked download whose build did not start, kept for the next try. */
const VERIFIED_PREFIX = `.verified-${OFFICE_VERSION}-`;
/** The profile for a LibreOffice of the person's, beside the versions. */
const OWN_PROFILE_FOLDER = "own-profile";

/** Past the first start on a slow disk with a virus scanner reading the whole app; only a start that hangs takes this long. */
const WARM_UP_TIMEOUT_MS = 10 * 60 * 1000;
/** How long another process's install may write nothing before a call gives up on it: past the longest quiet part, the first start. */
const OTHER_IDLE_MS = 20 * 60 * 1000;

function officeRoot(): string {
  return runtimeLayout(workspacePlaces().runtimeDir).office;
}

function versionDir(version = OFFICE_VERSION) {
  return path.join(officeRoot(), version);
}

/** The pinned version, when it is installed whole. */
export function downloadedOffice(): OfficeInstall | undefined {
  const dir = versionDir();
  let record: z.output<typeof InstallRecordSchema>;
  try {
    record = InstallRecordSchema.parse(
      // oxlint-disable-next-line studio/no-sync-content-read -- the runtime folder is on this computer's own disk
      JSON.parse(readFileSync(path.join(dir, INSTALL_RECORD), "utf8")),
    );
  } catch {
    return undefined;
  }
  const soffice = path.join(dir, record.soffice);
  return existsSync(soffice)
    ? {
        profileTemplate: path.join(dir, PROFILE_FOLDER),
        soffice,
        source: "downloaded",
        version: record.version,
      }
    : undefined;
}

let ownInstall: Promise<OfficeInstall | undefined> | undefined;

/**
 * A LibreOffice the person installed, at or above the pinned release line,
 * found once a run of the app. It runs with the app's profile, so their
 * own settings never apply.
 */
export function ownOffice(): Promise<OfficeInstall | undefined> {
  ownInstall ??= findOwnOffice().catch(() => undefined);
  return ownInstall;
}

async function findOwnOffice(): Promise<OfficeInstall | undefined> {
  const found = await ownOfficeCandidate();
  if (!found || !atLeastPinnedMajor(found.version)) {
    return undefined;
  }
  const profileTemplate = path.join(officeRoot(), OWN_PROFILE_FOLDER);
  await writeProfileTemplate(profileTemplate);
  return {
    profileTemplate,
    soffice: found.soffice,
    source: "own",
    version: found.version,
  };
}

async function ownOfficeCandidate(): Promise<
  { soffice: string; version: string } | undefined
> {
  if (process.platform === "darwin") {
    for (const app of [
      "/Applications/LibreOffice.app",
      path.join(os.homedir(), "Applications", "LibreOffice.app"),
    ]) {
      const soffice = path.join(app, "Contents", "MacOS", "soffice");
      const plist = await fs
        .readFile(path.join(app, "Contents", "Info.plist"), "utf8")
        .catch(() => "");
      const version =
        /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(
          plist,
        )?.[1];
      if (version && existsSync(soffice)) {
        return { soffice, version };
      }
    }
    return undefined;
  }
  if (process.platform === "win32") {
    return windowsOwnOffice();
  }
  for (const soffice of [
    ...(programSearchPath() ?? "")
      .split(path.delimiter)
      .filter((dir) => path.isAbsolute(dir))
      .map((dir) => path.join(dir, "soffice")),
    "/usr/lib/libreoffice/program/soffice",
  ]) {
    const installed = await systemInstalled(soffice);
    if (installed === undefined) {
      continue;
    }
    const version = await sofficeVersion(installed);
    if (version) {
      return { soffice: installed, version };
    }
  }
  return undefined;
}

/**
 * Where `file` really is, when that is a file the system installed: owned by
 * root, in a folder owned by root that no one else may change. The version
 * check runs it as the app, outside every sandbox, and a folder on PATH can
 * be one the agent may write (`~/.local/bin`), so a `soffice` it put there
 * would run there too; a link on PATH to the system's own is taken as it.
 */
async function systemInstalled(file: string): Promise<string | undefined> {
  try {
    const real = await fs.realpath(file);
    const [stats, folder] = await Promise.all([
      fs.stat(real),
      fs.stat(path.dirname(real)),
    ]);
    const isRoots = (each: { mode: number; uid: number }) =>
      each.uid === 0 && (each.mode & 0o022) === 0;
    return stats.isFile() && isRoots(stats) && isRoots(folder)
      ? real
      : undefined;
  } catch {
    return undefined;
  }
}

/** `LibreOffice 26.2.7.3 08df…` → `26.2.7.3`. */
function versionFromBanner(banner: string): string | undefined {
  return /LibreOffice\S*\s+(\d+\.\d+(?:\.\d+)*)/.exec(banner)?.[1];
}

async function sofficeVersion(soffice: string): Promise<string | undefined> {
  const result = await execa(soffice, ["--version"], {
    all: true,
    cancelSignal: AbortSignal.timeout(30_000),
    reject: false,
    stdin: "ignore",
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- undefined when the program cannot start
  return versionFromBanner(result.all ?? "");
}

/**
 * The installer's own record of where it put LibreOffice
 * (`HKLM\SOFTWARE\LibreOffice\UNO\InstallPath`, the `program` folder) and
 * the release lines it registered under `HKLM\SOFTWARE\LibreOffice\LibreOffice`.
 */
async function windowsOwnOffice(): Promise<
  { soffice: string; version: string } | undefined
> {
  const query = async (key: string, args: string[]) =>
    (
      await execa(windowsSystemProgram("reg"), ["query", key, ...args], {
        reject: false,
        stdin: "ignore",
      })
    ).stdout;
  const programDir = /REG_SZ\s+(.+)$/m
    .exec(
      await query("HKLM\\SOFTWARE\\LibreOffice\\UNO\\InstallPath", ["/ve"]),
    )?.[1]
    ?.trim();
  if (!programDir) {
    return undefined;
  }
  const soffice = path.join(programDir, "soffice.exe");
  const lines = [
    ...(await query("HKLM\\SOFTWARE\\LibreOffice\\LibreOffice", [])).matchAll(
      /\\LibreOffice\\(\d+\.\d+)\s*$/gm,
    ),
  ]
    .map(([, line = ""]) => line)
    .sort((a, b) => (atLeastPinnedMajor(a, b) ? -1 : 1));
  return existsSync(soffice) && lines[0]
    ? { soffice, version: lines[0] }
    : undefined;
}

/** What an install says as it goes, a line at a time. */
export type InstallProgress = (line: string) => void;

export type OfficeFailure = { reason: string };

let installing: Promise<OfficeFailure | OfficeInstall> | undefined;

/**
 * A LibreOffice to run: the pinned one when it is installed, the person's
 * own when it is recent enough, or the pinned one downloaded now. One
 * install runs at a time on this computer; a failure (offline, say) is
 * tried again by the next call.
 */
export async function ensureOffice(
  progress: InstallProgress = () => undefined,
): Promise<OfficeFailure | OfficeInstall> {
  const installed = downloadedOffice() ?? (await ownOffice());
  if (installed) {
    return installed;
  }
  installing ??= installPinned(progress)
    .catch((error: unknown) => ({
      reason: error instanceof Error ? error.message : String(error),
    }))
    .finally(() => {
      installing = undefined;
    });
  return installing;
}

async function installPinned(
  progress: InstallProgress,
): Promise<OfficeFailure | OfficeInstall> {
  const artifact = officeArtifact();
  if (!artifact) {
    return {
      reason: `TDF builds no LibreOffice for ${process.platform} on ${process.arch}`,
    };
  }
  const root = officeRoot();
  await fs.mkdir(root, { recursive: true });
  const held = await holdLock(root, progress);
  if (!held) {
    return downloadedOffice() ?? { reason: "another install did not finish" };
  }
  try {
    // Another process may have finished it while this one waited.
    const already = downloadedOffice();
    if (already) {
      return already;
    }
    await removeLeftovers(root);
    const installed = await downloadAndUnpack(artifact, root, progress);
    await removeOtherVersions(root);
    return installed;
  } finally {
    await fs.rm(path.join(root, LOCK_FILE), { force: true });
  }
}

/**
 * Takes the machine's install lock, waiting while another live process
 * holds it, however long its download takes. False when that one finished,
 * or stopped writing ({@link OTHER_IDLE_MS}).
 */
async function holdLock(
  root: string,
  progress: InstallProgress,
): Promise<boolean> {
  const lock = path.join(root, LOCK_FILE);
  const started = Date.now();
  let told = false;
  for (;;) {
    try {
      await fs.writeFile(lock, String(process.pid), { flag: "wx" });
      return true;
    } catch (error) {
      if (!isCode(error, "EEXIST")) {
        throw error;
      }
    }
    const holder = Number(await fs.readFile(lock, "utf8").catch(() => ""));
    if (!processAlive(holder)) {
      await fs.rm(lock, { force: true });
      continue;
    }
    if (
      Date.now() - Math.max(started, await lastWritten(root)) >
      OTHER_IDLE_MS
    ) {
      return false;
    }
    if (!told) {
      progress(
        "Another Instrument window is installing LibreOffice; waiting for it.",
      );
      told = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (downloadedOffice()) {
      return false;
    }
  }
}

/** When an install last wrote to its download or build in `root`. */
async function lastWritten(root: string): Promise<number> {
  const times = await Promise.all(
    (await fs.readdir(root).catch(() => [])).map((entry) =>
      fs.stat(path.join(root, entry)).then(
        (stats) => stats.mtimeMs,
        () => 0,
      ),
    ),
  );
  return Math.max(0, ...times);
}

/** One of the two builds a computer can install from. */
type Build = {
  bytes: number;
  file: string;
  /** Why the unpacked Mac app is not TDF's work unchanged, or nothing. */
  macProblem: (app: string) => Promise<string | undefined>;
  sha256: string;
  unpack: (download: string, dest: string) => Promise<void>;
  url: string;
};

/** Our repack from the mirror, then TDF's own, about two to three times the size. */
function buildsOf({ original, repack }: OfficeArtifact): Build[] {
  return [
    {
      ...repack,
      macProblem: macProgramsProblem,
      unpack: unpackRepack,
      url: repackUrl(repack),
    },
    {
      ...original,
      macProblem: macSignatureProblem,
      unpack: original.file.endsWith(".dmg")
        ? unpackDmg
        : original.file.endsWith(".msi")
          ? unpackMsi
          : unpackDebTarball,
      url: originalUrl(original),
    },
  ];
}

/** Where a checked download is kept when its build did not start. */
function verifiedFile(root: string, build: Build): string {
  return path.join(root, `${VERIFIED_PREFIX}${build.file}`);
}

async function download(build: Build, file: string, progress: InstallProgress) {
  const megabytes = Math.round(build.bytes / 1e6);
  progress(
    `Downloading LibreOffice ${OFFICE_VERSION} (${megabytes} MB), once for this computer…`,
  );
  await downloadPinned({
    file,
    onTenth: (bytes) => {
      progress(
        `  ${Math.floor((bytes / build.bytes) * 100)}% of ${megabytes} MB`,
      );
    },
    sha256: build.sha256,
    urls: [build.url],
  });
}

/** Unpacks a checked download into `staging`, and says where its `soffice` is there. */
async function unpackChecked(
  build: Build,
  file: string,
  staging: string,
): Promise<string> {
  await build.unpack(file, staging);
  const soffice = await findSoffice(staging);
  if (!soffice) {
    throw new Error("the unpacked build has no soffice");
  }
  if (process.platform === "darwin") {
    const app = soffice.split("/Contents/")[0] ?? soffice;
    const problem = await build.macProblem(path.join(staging, app));
    if (problem) {
      throw new Error(`the app is not TDF's, signed and unchanged: ${problem}`);
    }
  }
  return soffice;
}

type Staging = { dir: string; fileOf: (build: Build) => string; root: string };

/**
 * Puts a build in the staging folder: the download kept from a try whose
 * start failed, or the first of `builds` that downloads, unpacks and is TDF's
 * work.
 */
async function stageBuild(
  builds: readonly Build[],
  { dir, fileOf, root }: Staging,
  progress: InstallProgress,
): Promise<{ build: Build; soffice: string }> {
  const kept = builds.find((build) => existsSync(verifiedFile(root, build)));
  const failures: string[] = [];
  for (const build of kept ? [kept] : builds) {
    try {
      if (kept) {
        await fs.rename(verifiedFile(root, kept), fileOf(kept));
      } else {
        await download(build, fileOf(build), progress);
      }
      progress("Unpacking…");
      return { build, soffice: await unpackChecked(build, fileOf(build), dir) };
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      await fs.rm(dir, { force: true, recursive: true });
    }
  }
  throw new Error(failures.join("; "));
}

async function downloadAndUnpack(
  artifact: OfficeArtifact,
  root: string,
  progress: InstallProgress,
): Promise<OfficeInstall> {
  const started = Date.now();
  const tag = `${process.pid}-${randomUUID()}`;
  const builds = buildsOf(artifact);
  const fileOf = (build: Build) =>
    path.join(root, `.download-${tag}-${build.file}`);
  const staging = path.join(root, `.${OFFICE_VERSION}.building-${tag}`);
  try {
    const { build, soffice } = await stageBuild(
      builds,
      { dir: staging, fileOf, root },
      progress,
    );
    const profile = path.join(staging, PROFILE_FOLDER);
    try {
      await warmUp(path.join(staging, soffice), profile, staging);
    } catch (error) {
      // The download is good and only the start failed, so the next try
      // starts from it.
      await fs.rename(fileOf(build), verifiedFile(root, build));
      throw error;
    }
    await fs.writeFile(
      path.join(staging, INSTALL_RECORD),
      `${JSON.stringify({ soffice, version: OFFICE_VERSION })}\n`,
    );
    // One there is broken, or it would have been used, and a rename does not
    // replace a folder with files in it.
    await fs.rm(versionDir(), { force: true, recursive: true });
    await fs.rename(staging, versionDir());
    progress(
      `Installed LibreOffice ${OFFICE_VERSION} in ${Math.round((Date.now() - started) / 1000)}s.`,
    );
    const installed = downloadedOffice();
    if (!installed) {
      throw new Error("the install was not where it was put");
    }
    return installed;
  } finally {
    for (const build of builds) {
      await fs.rm(fileOf(build), { force: true });
    }
    await fs.rm(staging, { force: true, recursive: true });
  }
}

/**
 * Starts the new build once with the profile it will copy for every call,
 * which is the first launch's slow start paid at install, and the check
 * that it runs at all on this computer (a Linux system missing a library
 * fails here, with LibreOffice's own message). Held like any program the
 * app starts: it may change only the folder it is being installed in, and
 * on Linux `/tmp`, where LibreOffice makes its single-instance pipe whatever
 * `TMPDIR` says; with no writable `/tmp` or `/var/tmp` it stops at once
 * with "no valid pipe path found".
 */
async function warmUp(soffice: string, profile: string, staging: string) {
  await writeProfileTemplate(profile);
  const temp = path.join(staging, ".tmp");
  await fs.mkdir(temp, { recursive: true });
  const spawned = wrapNativeCommand(
    soffice,
    [
      `-env:UserInstallation=${profileUrl(profile)}`,
      "--headless",
      "--norestore",
      "--nologo",
      "--terminate_after_init",
    ],
    // Null where native commands run unsandboxed: left undefined, the
    // install would be held to the shell call it runs in, whose reach has
    // the office folder read-only, and LibreOffice could not make its
    // profile.
    appNativeReach([
      staging,
      ...(process.platform === "linux" ? ["/tmp"] : []),
    ]) ?? null,
  );
  const env = {
    ...inheritedEnv(programEnv(), spawned),
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
  };
  const launch = launchNative(spawned, { env });
  const result = await execa(launch.file, launch.args, {
    all: true,
    cancelSignal: AbortSignal.timeout(WARM_UP_TIMEOUT_MS),
    env,
    extendEnv: false,
    reject: false,
    stdin: "ignore",
  });
  await fs.rm(temp, { force: true, recursive: true });
  if (result.exitCode !== 0) {
    throw new Error(
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- undefined when the program cannot start
      `LibreOffice did not start (exit ${String(result.exitCode)}): ${(result.all ?? "").trim().slice(0, 2000)}`,
    );
  }
  // What it rewrote on exit is put back, so every call runs with ours.
  if (!(await profileKeepsSettings(profile))) {
    await writeProfileTemplate(profile);
  }
  await fs.rm(path.join(profile, "user", "temp"), {
    force: true,
    recursive: true,
  });
}

/** Downloads and staging folders a process that ended left behind. */
async function removeLeftovers(root: string) {
  for (const entry of await fs.readdir(root).catch(() => [])) {
    const pid = /^\.(?:download|.+\.building)-(\d+)-/.exec(entry)?.[1];
    if (pid !== undefined && !processAlive(Number(pid))) {
      await fs
        .rm(path.join(root, entry), { force: true, recursive: true })
        .catch(() => undefined);
    }
  }
}

/**
 * Every version but the pinned one, and any download kept for another try. A
 * call still running from an older version holds its files open, which on
 * Windows fails the removal, and it is tried again at the next install.
 */
async function removeOtherVersions(root: string) {
  for (const entry of await fs.readdir(root).catch(() => [])) {
    const isOther = /^\d+(\.\d+)+$/.test(entry) && entry !== OFFICE_VERSION;
    if (isOther || entry.startsWith(".verified-")) {
      await fs
        .rm(path.join(root, entry), { force: true, recursive: true })
        .catch(() => undefined);
    }
  }
}

/** The downloaded install's version and size, for Settings. */
export async function officeStorage(): Promise<
  undefined | { bytes: number; path: string; version: string }
> {
  const root = officeRoot();
  const versions = (await fs.readdir(root).catch(() => [])).filter((entry) =>
    /^\d+(\.\d+)+$/.test(entry),
  );
  if (versions.length === 0) {
    return undefined;
  }
  return {
    bytes: await folderBytes(root),
    path: root,
    version: versions.sort().at(-1) ?? OFFICE_VERSION,
  };
}

async function folderBytes(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await filesUnder(dir).catch(() => [])) {
    if (entry.isFile()) {
      total += await fs
        .lstat(path.join(entry.parentPath, entry.name))
        .then((stat) => stat.size)
        .catch(() => 0);
    }
  }
  return total;
}

/**
 * Removes every downloaded version. The next `office` call downloads the
 * pinned one again. Refused while an install is running.
 */
export async function removeOffice(): Promise<OfficeFailure | undefined> {
  const root = officeRoot();
  const holder = Number(
    await fs.readFile(path.join(root, LOCK_FILE), "utf8").catch(() => ""),
  );
  if (installing || processAlive(holder)) {
    return { reason: "installing" };
  }
  await fs.rm(root, { force: true, maxRetries: 3, recursive: true });
  // The `soffice` wrapper names what is gone; a LibreOffice of the
  // person's gets it again at its next call.
  const bin = runtimeLayout(workspacePlaces().runtimeDir).bin;
  for (const name of ["soffice", "soffice.cmd"]) {
    await fs.rm(path.join(bin, name), { force: true });
  }
  return undefined;
}

function isCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

function processAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isCode(error, "EPERM");
  }
}
