import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { ZipPackage } from "../office/zip";
import { downloadPinned } from "../pinned-download";
import {
  appInApplications,
  APP_SIGNATURES,
  type AppSignatures,
} from "./app-program";
import { type AppBundle } from "./catalog";
import { BUNDLE_PROGRAM_PATH } from "./manifest";

/**
 * Servers a Mac app's developer ships as a download of their own, an `.mcpb`
 * bundle: a zip with the server's program in it. One runs outside every
 * sandbox, so what is started is the developer's program and nothing else:
 * it is downloaded and unpacked here, into a folder no chat reaches, and is
 * signed by the team that signed the installed app it works in, checked when
 * it is installed and again at every start. Only the program is signed, not
 * the files beside it, so a bundle the directory lists is also held to its
 * checksum, and of one it does not list the program alone is unpacked.
 * Nothing a bundle says about how to start it is used but which file the
 * program is.
 */

/** What is installed in an app's server folder, beside the unpacked bundle. */
const RECORD_FILE = "bundle.json";

const BundleRecordSchema = z.object({
  /** The Mac app whose developer signed it, by its bundle id. */
  bundleId: z.string(),
  /** The folder it is unpacked in, inside the server folder. */
  folder: z.uuid(),
  program: z.string().regex(BUNDLE_PROGRAM_PATH),
  /** The checksum it was downloaded against, for one the directory lists. */
  sha256: z.string().optional(),
  teamId: z.string(),
  url: z.string(),
});

type BundleRecord = z.output<typeof BundleRecordSchema>;

/** What a bundle's own manifest says of its server, as far as it is read. */
const BundleManifestSchema = z.object({
  compatibility: z
    .object({ platforms: z.array(z.string()).optional() })
    .optional(),
  server: z.object({ entry_point: z.string(), type: z.string() }),
});

/** The most a bundle may be, zipped and unpacked, and the most files in it. */
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 500 * 1024 * 1024;
const MAX_FILES = 5000;

const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;

type Failure = { error: string };

/** Installs under way, by server folder, which a second start waits on. */
const installing = new Map<string, Promise<BundleRecord | Failure>>();

/**
 * The program of an app's bundle, installed first where it is not here yet
 * or the directory lists another version. An error says what went wrong in
 * words for the agent.
 */
export async function appBundleProgram({
  appName,
  bundleId,
  dir,
  listed,
  signatures = APP_SIGNATURES,
  url,
}: {
  appName: string;
  /** The installed Mac app whose developer has to have signed the server. */
  bundleId: string;
  /** The app's server folder, which no chat reaches. */
  dir: string;
  /** The directory's listing for the Mac app, which decides everything where there is one. */
  listed: AppBundle | undefined;
  signatures?: AppSignatures;
  /** Where the setup says the bundle is, for one the directory does not list. */
  url: string;
}): Promise<Failure | { path: string }> {
  if (signatures.platform !== "darwin") {
    return { error: `${appName}'s own server runs only on a Mac.` };
  }
  const here = await readRecord(dir);
  if (here !== undefined && isWanted(here, { bundleId, listed, url })) {
    const program = programPath(dir, here);
    if (await signatures.isSignedBy(program, here.teamId)) {
      return { path: program };
    }
  }
  const under = installing.get(dir);
  const install =
    under ??
    installBundle({ appName, bundleId, dir, listed, signatures, url })
      .catch((error: unknown) => ({
        error: `Could not install ${appName}'s server: ${error instanceof Error ? error.message : String(error)}`,
      }))
      .finally(() => installing.delete(dir));
  installing.set(dir, install);
  const installed = await install;
  if ("error" in installed) {
    return installed;
  }
  return isWanted(installed, { bundleId, listed, url })
    ? { path: programPath(dir, installed) }
    : {
        error: `${appName}'s server was being installed from another setup. Try again.`,
      };
}

/** Whether what is installed is what the listing, or else the setup, names. */
function isWanted(
  record: BundleRecord,
  {
    bundleId,
    listed,
    url,
  }: { bundleId: string; listed: AppBundle | undefined; url: string },
): boolean {
  return (
    record.bundleId === bundleId &&
    (listed === undefined
      ? record.url === url
      : record.sha256 === listed.sha256 &&
        record.program === listed.program &&
        record.teamId === listed.teamId)
  );
}

function programPath(dir: string, record: BundleRecord): string {
  return path.join(dir, record.folder, record.program);
}

async function readRecord(dir: string): Promise<BundleRecord | undefined> {
  try {
    return BundleRecordSchema.parse(
      JSON.parse(await fs.readFile(path.join(dir, RECORD_FILE), "utf8")),
    );
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a record that cannot be read has the server downloaded and checked again
  } catch {
    return undefined;
  }
}

async function installBundle({
  appName,
  bundleId,
  dir,
  listed,
  signatures,
  url,
}: {
  appName: string;
  bundleId: string;
  dir: string;
  listed: AppBundle | undefined;
  signatures: AppSignatures;
  url: string;
}): Promise<BundleRecord | Failure> {
  const signer = await signerOfApp(bundleId, signatures);
  if ("error" in signer) {
    return signer;
  }
  if (listed !== undefined && signer.teamId !== listed.teamId) {
    return {
      error: `The ${signer.name} installed here is not signed by the developer the directory lists for it, so its server was not downloaded. Tell the user.`,
    };
  }

  const folder = randomUUID();
  const unpacked = path.join(dir, folder);
  await fs.mkdir(unpacked, { recursive: true });
  let isInstalled = false;
  try {
    const bytes = listed
      ? await downloadListed(listed, path.join(unpacked, "download"))
      : await download(url);
    const zip = ZipPackage.read(bytes);
    const program = listed?.program ?? programNamedIn(zip);
    await unpack(zip, unpacked, listed ? zip.names() : [program]);
    const file = path.join(unpacked, program);
    const stat = await fs.lstat(file).catch(() => undefined);
    if (!stat?.isFile()) {
      return {
        error: `The download from ${new URL(listed?.url ?? url).host} does not have the server it names (${program}).`,
      };
    }
    await fs.chmod(file, 0o755);
    if (!(await signatures.isSignedBy(file, signer.teamId))) {
      return {
        error: `The server downloaded for ${appName} is not signed by ${signer.name}'s developer, so it was not installed. Tell the user; do not look for another copy.`,
      };
    }
    const record: BundleRecord = {
      bundleId,
      folder,
      program,
      ...(listed && { sha256: listed.sha256 }),
      teamId: signer.teamId,
      url: listed?.url ?? url,
    };
    // Written whole beside the record it replaces, so a stop part way leaves
    // the earlier version in use.
    const next = path.join(unpacked, `.${RECORD_FILE}`);
    await fs.writeFile(next, JSON.stringify(record));
    await fs.rename(next, path.join(dir, RECORD_FILE));
    isInstalled = true;
    await removeOthers(dir, folder);
    return record;
  } finally {
    if (!isInstalled) {
      await fs.rm(unpacked, { force: true, recursive: true });
    }
  }
}

/** Clears an earlier version, and what a stopped install left. */
async function removeOthers(dir: string, folder: string): Promise<void> {
  for (const name of await fs.readdir(dir)) {
    if (name !== folder && name !== RECORD_FILE) {
      await fs
        .rm(path.join(dir, name), { force: true, recursive: true })
        .catch(() => undefined);
    }
  }
}

type AppSigner = {
  developer?: string;
  /** The app's own name, from its file. */
  name: string;
  /** Where the app is. */
  path: string;
  teamId: string;
};

/**
 * Who an installed Mac app says signed it, for a card to name. Quick, since
 * the app's files are not checked against the signature: what is run is held
 * to `signerOfApp`.
 */
export async function signerNamedByApp(
  bundleId: string,
  signatures: AppSignatures = APP_SIGNATURES,
): Promise<AppSigner | Failure> {
  if (signatures.platform !== "darwin") {
    return { error: "A Mac app's own server runs only on a Mac." };
  }
  const app = await appInApplications(bundleId, bundleId, signatures);
  if ("error" in app) {
    return app;
  }
  const name = path.basename(app.path, ".app");
  const signer = await signatures.signerOf(app.path);
  return signer === undefined
    ? { error: noSignature(name) }
    : { ...signer, name, path: app.path };
}

/**
 * Who signed an installed Mac app, with the app unaltered since: the team its
 * servers have to be signed by too.
 */
export async function signerOfApp(
  bundleId: string,
  signatures: AppSignatures = APP_SIGNATURES,
): Promise<AppSigner | Failure> {
  const signer = await signerNamedByApp(bundleId, signatures);
  return "error" in signer ||
    (await signatures.isSignedBy(signer.path, signer.teamId))
    ? signer
    : { error: noSignature(signer.name) };
}

function noSignature(name: string): string {
  return `${name} has no developer signature to hold its server to, so its server is not run.`;
}

async function downloadListed(
  { sha256, url }: AppBundle,
  file: string,
): Promise<Uint8Array> {
  await downloadPinned({ file, sha256, urls: [url] });
  const bytes = await fs.readFile(file);
  await fs.rm(file);
  return bytes;
}

/** A bundle the directory has no checksum for, held to a size and to https all the way. */
async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
  }
  if (!response.url.startsWith("https://")) {
    await response.body.cancel();
    throw new Error("the download left https");
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.length;
    if (received > MAX_DOWNLOAD_BYTES) {
      throw new Error("the download is too large to be a server");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The program a bundle's own manifest names. Its arguments and environment
 * are not read: neither is signed, and either could have the developer's
 * program do something it was not made for.
 */
function programNamedIn(zip: ZipPackage): string {
  const { compatibility, server } = BundleManifestSchema.parse(
    JSON.parse(zip.text("manifest.json") ?? "null"),
  );
  if (server.type !== "binary") {
    throw new Error(
      `the bundle runs on ${server.type}, and only one that is a signed program can be checked`,
    );
  }
  if (compatibility?.platforms?.includes("darwin") === false) {
    throw new Error("the bundle has no server for the Mac");
  }
  const program = server.entry_point.replace(/^\.\//, "");
  if (!BUNDLE_PROGRAM_PATH.test(program)) {
    throw new Error("the bundle names no program inside itself");
  }
  return program;
}

/**
 * Writes the named files of a bundle under `dest`, each as a plain file whatever the zip
 * says it is, so no link in one leads anywhere. A name that would land
 * outside `dest` refuses the whole bundle.
 */
async function unpack(
  zip: ZipPackage,
  dest: string,
  names: string[],
): Promise<void> {
  if (names.length > MAX_FILES) {
    throw new Error("the bundle has too many files");
  }
  const outside = names.find(
    (name) =>
      name.includes("\\") ||
      name.includes("\0") ||
      path.posix.isAbsolute(name) ||
      name.split("/").includes(".."),
  );
  if (outside !== undefined) {
    throw new Error("the bundle has a file that would land outside its folder");
  }
  let left = MAX_UNPACKED_BYTES;
  for (const name of names) {
    if (name.endsWith("/")) {
      continue;
    }
    const bytes = zip.get(name, left);
    if (bytes === undefined) {
      continue;
    }
    left -= bytes.length;
    if (left < 0) {
      throw new Error("the bundle is too large unpacked");
    }
    const file = path.join(dest, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes, { mode: 0o644 });
  }
}
