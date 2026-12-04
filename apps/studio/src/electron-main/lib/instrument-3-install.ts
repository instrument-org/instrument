/**
 * Installs the new Instrument (3.0) over this Mac build, which Squirrel.Mac
 * can't do because 3.0 has another bundle identifier. Install on the Get the
 * new Instrument card downloads the zip the `mac/` feed lists for this Mac,
 * checks its sha512 against the feed, unpacks it with `ditto`, and checks the
 * app it holds: a valid, notarized signature from the team that signed this
 * build, 3.0's identifier, and the feed's version. A helper then lets the
 * new app read this build's Safe Storage keychain item (keychain-handoff.ts).
 * Then this app quits, and a detached script it started first swaps the
 * bundles once this process has exited and opens the new app.
 *
 * An app the script couldn't replace (outside an Applications folder, in a
 * folder this user can't write, or run translocated) never downloads: the
 * card goes straight to the fallback, which quits and opens the download page.
 */
import { requestQuitApproval } from "@/electron-main/lib/quit";
import { openExternal } from "@/electron-main/lib/open-external";
import { publisher } from "@/electron-main/rpc/publisher";
import { app, net } from "electron";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import semver from "semver";
import { parse as parseYaml } from "yaml";

import { createScopedLogger } from "./electron-logger";
import { channelFeedUrl, instrument3Release } from "./instrument-3";
import { handOverKeychainItem, INSTALL_LOG_NAME } from "./keychain-handoff";

const log = createScopedLogger("Instrument3Install");

/** The Mac bundle identifier of 3.0 and later. */
const INSTRUMENT_3_IDENTIFIER = "com.oldhabit.instrument";

/** How long the install script waits for this process to exit. */
const EXIT_WAIT_SECONDS = 120;

/** What the card shows of the install. */
export type Instrument3Install =
  | { total: number; transferred: number; type: "downloading" }
  | { type: "failed" }
  | { type: "installing" }
  | { type: "offered" };

/** The zip a Mac feed lists for one architecture. */
export type Instrument3Zip = {
  sha512: string;
  size: number | undefined;
  url: string;
  version: string;
};

/** Runs a command and resolves to its output, or rejects when it fails. */
export type RunCommand = (
  file: string,
  args: string[],
) => Promise<{ stderr: string; stdout: string }>;

const runCommand: RunCommand = async (file, args) => {
  const { stderr, stdout } = await promisify(execFile)(file, args, {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 5 * 60_000,
  });
  return { stderr, stdout };
};

let state: Instrument3Install = { type: "offered" };
let download: AbortController | undefined;
// The app already unpacked and checked, kept when the person declines the
// quit, so Install again checks it again and goes straight to the quit.
let staged: undefined | { app: string; version: string; work: string };

/** Where the install stands. */
export function instrument3InstallState(): Instrument3Install {
  return state;
}

function setState(next: Instrument3Install) {
  state = next;
  publisher.publish("instrument3.install", null);
}

/** The architecture of this Mac, read through Rosetta when an x64 build runs on Apple silicon. */
export function macArch({
  arch,
  translated,
}: {
  arch: string;
  translated: boolean;
}): "arm64" | "x64" {
  return arch === "arm64" || translated ? "arm64" : "x64";
}

/**
 * The zip a Mac feed lists for `arch`, its URL resolved against the feed's:
 * the merged JSON feed or electron-builder's YAML, read alike since JSON is
 * YAML. A file is the arm64 one when its URL names `arm64`, as
 * `MacUpdater.filterFilesForArch` reads it.
 */
export function feedZip(
  feedText: string,
  feedUrl: string,
  arch: "arm64" | "x64",
): Instrument3Zip | undefined {
  let feed: unknown;
  try {
    feed = parseYaml(feedText);
  } catch {
    return undefined;
  }
  if (
    typeof feed !== "object" ||
    feed === null ||
    !("version" in feed) ||
    typeof feed.version !== "string" ||
    !("files" in feed) ||
    !Array.isArray(feed.files)
  ) {
    return undefined;
  }
  const { version } = feed;
  const files: unknown[] = feed.files;
  for (const file of files) {
    if (
      typeof file !== "object" ||
      file === null ||
      !("url" in file) ||
      typeof file.url !== "string" ||
      !("sha512" in file) ||
      typeof file.sha512 !== "string" ||
      !file.url.toLowerCase().endsWith(".zip") ||
      file.url.includes("arm64") !== (arch === "arm64")
    ) {
      continue;
    }
    return {
      sha512: file.sha512,
      size:
        "size" in file && typeof file.size === "number" ? file.size : undefined,
      url: new URL(file.url, feedUrl).href,
      version,
    };
  }
  return undefined;
}

/** The `.app` bundle an executable inside it runs from. */
export function appBundleOf(executable: string): string | undefined {
  const bundle = path.resolve(executable, "..", "..", "..");
  return bundle.endsWith(".app") ? bundle : undefined;
}

/**
 * Why the script couldn't replace the app at `bundle`, or undefined when it
 * can: it has to be in an Applications folder, not translocated, with both
 * the bundle and its folder writable by this user, since moving a folder
 * rewrites its `..`.
 */
export function installLocationProblem({
  bundle,
  canWrite,
  inApplicationsFolder,
}: {
  bundle: string | undefined;
  canWrite: (folder: string) => boolean;
  inApplicationsFolder: boolean;
}): string | undefined {
  if (!bundle) {
    return "it isn't running from an app bundle";
  }
  if (bundle.includes("/AppTranslocation/")) {
    return `macOS runs it translocated, from ${bundle}`;
  }
  if (!inApplicationsFolder) {
    return `${bundle} isn't in an Applications folder`;
  }
  if (!canWrite(path.dirname(bundle))) {
    return `${path.dirname(bundle)} isn't writable`;
  }
  if (!canWrite(bundle)) {
    return `${bundle} isn't writable`;
  }
  return undefined;
}

function isWritable(folder: string) {
  try {
    fs.accessSync(folder, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The team in `codesign -dv` output, or undefined for an app no team signed. */
export function teamIdentifier(codesignOutput: string): string | undefined {
  return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(codesignOutput)?.[1];
}

/**
 * Why the designated requirement in `codesign -d -r-` output doesn't hold the
 * new app to 3.0's identifier and `team`, or undefined when it does.
 */
export function requirementProblem(
  codesignOutput: string,
  team: string,
): string | undefined {
  const requirement = /^designated => (.+)$/m.exec(codesignOutput)?.[1];
  if (!requirement) {
    return "it has no designated requirement";
  }
  const identifier = /\bidentifier "?([\w.-]+)"?/.exec(requirement)?.[1];
  if (identifier !== INSTRUMENT_3_IDENTIFIER) {
    return `its designated requirement names identifier ${identifier ?? "none"}`;
  }
  if (!requirement.includes("anchor apple generic")) {
    return "its designated requirement doesn't need an Apple-issued certificate";
  }
  const named = /certificate leaf\[subject\.OU\] = "?([A-Z0-9]+)"?/.exec(
    requirement,
  )?.[1];
  if (named !== team) {
    return `its designated requirement names team ${named ?? "none"}`;
  }
  return undefined;
}

/**
 * Why the app at `newApp` isn't the new Instrument from the team that signed
 * `runningApp`, at `version`, or undefined when it is.
 */
export async function verifyNewApp({
  newApp,
  run = runCommand,
  runningApp,
  version,
}: {
  newApp: string;
  run?: RunCommand;
  runningApp: string;
  version: string;
}): Promise<string | undefined> {
  const output = async (file: string, args: string[]) => {
    const { stderr, stdout } = await run(file, args);
    return `${stdout}\n${stderr}`;
  };
  const team = teamIdentifier(
    await output("/usr/bin/codesign", ["-dv", "--verbose=2", runningApp]),
  );
  if (!team) {
    return "this build isn't signed by a team";
  }
  try {
    await run("/usr/bin/codesign", [
      "--verify",
      "--deep",
      "--strict",
      `-R=identifier "${INSTRUMENT_3_IDENTIFIER}" and anchor apple generic and certificate leaf[subject.OU] = "${team}"`,
      newApp,
    ]);
  } catch (error) {
    return `its signature didn't verify: ${errorText(error)}`;
  }
  try {
    await run("/usr/sbin/spctl", ["--assess", "--type", "execute", newApp]);
  } catch (error) {
    return `Gatekeeper refused it: ${errorText(error)}`;
  }
  const problem = requirementProblem(
    await output("/usr/bin/codesign", ["-d", "-r-", newApp]),
    team,
  );
  if (problem) {
    return problem;
  }
  const { stdout } = await run("/usr/bin/plutil", [
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    "-o",
    "-",
    path.join(newApp, "Contents", "Info.plist"),
  ]);
  const found = stdout.trim();
  if (found !== version) {
    return `it is version ${found}, and the feed lists ${version}`;
  }
  return undefined;
}

function errorText(error: unknown) {
  if (error && typeof error === "object" && "stderr" in error) {
    const stderr = String(error.stderr).trim();
    if (stderr) {
      return stderr;
    }
  }
  return error instanceof Error ? error.message : String(error);
}

function shellQuote(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The script that swaps the apps once process `pid` has exited: the running
 * bundle moves aside to `backup`, the new app moves to its path, and opens.
 * A move that fails puts the old app back and opens it. The old app then
 * goes to the Trash, and stays at `backup` when it can't.
 */
export function installScript({
  backup,
  bundle,
  logFile,
  newApp,
  pid,
  trash,
}: {
  backup: string;
  bundle: string;
  logFile: string;
  newApp: string;
  pid: number;
  trash: string;
}): string {
  return `#!/bin/bash
log() { printf '%s %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> ${shellQuote(logFile)}; }
app=${shellQuote(bundle)}
new=${shellQuote(newApp)}
backup=${shellQuote(backup)}
trash=${shellQuote(trash)}
log "waiting for ${pid} to exit"
for _ in $(seq 1 ${EXIT_WAIT_SECONDS * 5}); do
  kill -0 ${pid} 2>/dev/null || break
  sleep 0.2
done
if kill -0 ${pid} 2>/dev/null; then
  log "${pid} is still running; leaving the app as it is"
  exit 1
fi
if ! mv "$app" "$backup"; then
  log "couldn't move the old app aside"
  open "$app"
  exit 1
fi
if ! mv "$new" "$app"; then
  log "couldn't move the new app in; putting the old one back"
  rm -rf "$app"
  mv "$backup" "$app"
  open "$app"
  exit 1
fi
log "installed the new app"
open "$app" || log "couldn't open the new app"
if [ -e "$trash" ]; then
  trash="\${trash%.app} $(date +%s).app"
fi
mv "$backup" "$trash" || log "left the old app at $backup"
`;
}

/**
 * Lets the verified new app read the Safe Storage keychain item, which has to
 * happen while this build still runs, and says whether the install can go
 * on. A failed handoff only logs: the new app's first-launch guide covers the
 * keychain prompt. The install stops only while the helper's stash is left,
 * so the new app never starts with the item missing.
 */
async function handOverKeychain(newApp: string): Promise<boolean> {
  const { outcome, output, restore, settled } = await handOverKeychainItem({
    newApp,
  });
  const restored = restore
    ? `; restore: ${restore.outcome}\n${restore.output}`
    : "";
  // oxlint-disable-next-line studio/no-os-words -- a log line from a Mac-only install
  const message = `Keychain handoff to ${newApp}: ${outcome}\n${output}${restored}`;
  if (outcome === "handed-over" || outcome === "nothing-to-hand-over") {
    log.info(message);
  } else {
    log.warn(message);
  }
  return settled;
}

/**
 * Downloads `zip` to `file`, reporting progress, and rejects when its sha512
 * isn't the feed's or `signal` aborts it.
 */
export async function downloadZip({
  fetchImpl = (url, init) => net.fetch(url, init),
  file,
  onProgress,
  signal,
  zip,
}: {
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  file: string;
  onProgress: (transferred: number, total: number) => void;
  signal: AbortSignal;
  zip: Instrument3Zip;
}): Promise<void> {
  const response = await fetchImpl(zip.url, { cache: "no-store", signal });
  if (!response.ok || !response.body) {
    throw new Error(`${zip.url} answered ${response.status.toString()}`);
  }
  const total = zip.size ?? Number(response.headers.get("content-length") ?? 0);
  const hash = createHash("sha512");
  let transferred = 0;
  let reported = -1;
  // The DOM's ReadableStream and Node's are the same object at runtime and
  // differ only in their declared types.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  const body = Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
  body.on("data", (chunk: Buffer) => {
    hash.update(chunk);
    transferred += chunk.length;
    // Once per whole percent: each report is a redraw in every window.
    const percent = total ? Math.floor((transferred / total) * 100) : 0;
    if (percent !== reported) {
      reported = percent;
      onProgress(transferred, total);
    }
  });
  await pipeline(body, fs.createWriteStream(file), { signal });
  const actual = hash.digest("base64");
  if (actual !== zip.sha512) {
    throw new Error(
      `its sha512 is ${actual}, and the feed published ${zip.sha512}`,
    );
  }
}

/** The one `.app` in `folder`. */
function appIn(folder: string): string {
  const apps = fs.readdirSync(folder).filter((name) => name.endsWith(".app"));
  if (apps.length !== 1 || !apps[0]) {
    throw new Error(`the zip holds ${apps.length.toString()} apps`);
  }
  return path.join(folder, apps[0]);
}

function runningBundle() {
  return appBundleOf(process.execPath);
}

/** Why this app can't be replaced where it is, or undefined when it can. */
function locationProblem() {
  return installLocationProblem({
    bundle: runningBundle(),
    canWrite: isWritable,
    inApplicationsFolder: app.isInApplicationsFolder(),
  });
}

function fail(message: string, error?: unknown) {
  log.warn(`Couldn't install the new Instrument: ${message}`, error);
  setState({ type: "failed" });
}

/**
 * Downloads, checks and installs the new Instrument, ending in a quit, or
 * moves the card to the fallback. `updaterStatus` is the 2.x updater's: with
 * a 2.x build staged, Squirrel.Mac would replace the app at the same path as
 * the script on exit.
 */
export async function installInstrument3({
  updaterStatus,
}: {
  updaterStatus: string | undefined;
}): Promise<void> {
  if (state.type === "downloading" || state.type === "installing") {
    return;
  }
  const problem =
    locationProblem() ??
    (updaterStatus === "downloaded" || updaterStatus === "installing"
      ? "a 2.x update is staged"
      : undefined);
  if (problem) {
    fail(problem);
    return;
  }
  if (staged) {
    const ready = staged;
    setState({ type: "installing" });
    try {
      const bundle = runningBundle();
      const verdict = bundle
        ? await verifyNewApp({
            newApp: ready.app,
            runningApp: bundle,
            version: ready.version,
          })
        : "it isn't running from an app bundle";
      if (verdict) {
        throw new Error(`refused ${ready.app}: ${verdict}`);
      }
      await quitToInstall(ready);
    } catch (error) {
      fail("the downloaded app no longer passes its checks", error);
    }
    return;
  }
  const work = fs.mkdtempSync(path.join(app.getPath("temp"), "instrument-3-"));
  const controller = new AbortController();
  download = controller;
  setState({ total: 0, transferred: 0, type: "downloading" });
  try {
    const feedUrl = channelFeedUrl();
    const response = await net.fetch(feedUrl, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${feedUrl} answered ${response.status.toString()}`);
    }
    const arch = macArch({
      arch: process.arch,
      translated: app.runningUnderARM64Translation,
    });
    const zip = feedZip(await response.text(), feedUrl, arch);
    if (!zip || semver.major(semver.coerce(zip.version) ?? "0.0.0") < 3) {
      throw new Error(`${feedUrl} lists no 3.x zip for ${arch}`);
    }
    const file = path.join(
      work,
      path.posix.basename(new URL(zip.url).pathname),
    );
    await downloadZip({
      file,
      onProgress: (transferred, total) => {
        setState({ total, transferred, type: "downloading" });
      },
      signal: controller.signal,
      zip,
    });
    setState({ type: "installing" });
    const unpacked = path.join(work, "unpacked");
    await runCommand("/usr/bin/ditto", ["-x", "-k", file, unpacked]);
    fs.rmSync(file, { force: true });
    const newApp = appIn(unpacked);
    const bundle = runningBundle();
    const verdict = bundle
      ? await verifyNewApp({ newApp, runningApp: bundle, version: zip.version })
      : "it isn't running from an app bundle";
    if (verdict) {
      throw new Error(`refused ${newApp}: ${verdict}`);
    }
    staged = { app: newApp, version: zip.version, work };
    await quitToInstall(staged);
  } catch (error) {
    if (controller.signal.aborted) {
      log.info("Download of the new Instrument canceled");
      setState({ type: "offered" });
    } else {
      fail("the download or its checks failed", error);
    }
    if (!staged) {
      fs.rmSync(work, { force: true, recursive: true });
    }
  } finally {
    if (download === controller) {
      download = undefined;
    }
  }
}

/** Stops a download under way; the card offers Install again. */
export function cancelInstrument3Download() {
  download?.abort();
}

async function quitToInstall(ready: {
  app: string;
  version: string;
  work: string;
}) {
  const bundle = runningBundle();
  if (!bundle) {
    fail("it isn't running from an app bundle");
    return;
  }
  if (!(await handOverKeychain(ready.app))) {
    // oxlint-disable-next-line studio/no-os-words -- a log line from a Mac-only install
    fail("the keychain handoff left its stash");
    return;
  }
  if (!(await requestQuitApproval())) {
    log.info("Quit declined; the new Instrument stays ready to install");
    setState({ type: "offered" });
    return;
  }
  const script = installScript({
    backup: path.join(
      ready.work,
      `${path.basename(bundle, ".app")} ${app.getVersion()}.app`,
    ),
    bundle,
    logFile: path.join(app.getPath("userData"), INSTALL_LOG_NAME),
    newApp: ready.app,
    pid: process.pid,
    trash: path.join(
      os.homedir(),
      ".Trash",
      `${path.basename(bundle, ".app")} ${app.getVersion()}.app`,
    ),
  });
  const scriptFile = path.join(ready.work, "install.sh");
  fs.writeFileSync(scriptFile, script, { mode: 0o755 });
  spawn("/bin/bash", [scriptFile], { detached: true, stdio: "ignore" }).unref();
  log.info(`Installing Instrument ${ready.version} through ${scriptFile}`);
  app.quit();
}

/**
 * The fallback: quits, once nothing running is in the way, and opens the
 * download page on the updater's channel.
 */
export async function quitAndDownloadInstrument3(): Promise<void> {
  const release = instrument3Release();
  if (!release || !(await requestQuitApproval())) {
    return;
  }
  await openExternal(release.downloadUrl);
  app.quit();
}
