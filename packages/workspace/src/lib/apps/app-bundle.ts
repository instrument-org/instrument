import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { noop } from "radashi";
import { z } from "zod";

import { ZipPackage } from "../office/zip";
import {
  appInApplications,
  APP_SIGNATURES,
  type AppSignatures,
} from "./app-program";
import { BUNDLE_PROGRAM_PATH, isBundleAddress } from "./manifest";

/**
 * Servers a Mac app's developer ships as a download of their own, an `.mcpb`
 * bundle: a zip with the server's program in it. One runs outside every
 * sandbox, so what is started is the developer's program and nothing else:
 * it is downloaded and unpacked here, into a folder no chat reaches, and is
 * signed by the team that signed the installed app it works in, checked when
 * it is installed and again at every start. Any other code in the bundle is
 * held to that signature when it is installed. Nothing a bundle says about
 * how to start it is used but which file the program is.
 *
 * The version is the developer's to choose: a newer one is looked for once a
 * day, after a start, and is used from the next start on. The version here
 * stays in use until a newer one has passed every check
 * (docs/decisions/2026-12-30-mac-app-servers-follow-their-developers-releases.md).
 */

/** What is installed in an app's server folder, beside the unpacked bundle. */
const RECORD_FILE = "bundle.json";

const BundleRecordSchema = z.object({
  /** The Mac app whose developer signed it, by its bundle id. */
  bundleId: z.string(),
  /** When a newer version was last looked for, in ms. */
  checkedAt: z.number().optional(),
  /** The folder it is unpacked in, inside the server folder. */
  folder: z.uuid(),
  program: z.string().regex(BUNDLE_PROGRAM_PATH),
  /** Who signed the installed app when this was installed, and so the program. */
  teamId: z.string(),
  /** Why the newest version was not installed, when it was not. */
  updateProblem: z.string().optional(),
  /** The address the directory or the setup gives, which newer versions are found from. */
  url: z.string(),
  /** What tells this version from another (`newestDownload`). */
  version: z.string().optional(),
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
const LOOK_TIMEOUT_MS = 10 * 1000;

/** How long after looking for a newer version the next look is. */
const LOOK_AGAIN_MS = 24 * 60 * 60 * 1000;

type Failure = { error: string };

type Bundle = {
  appName: string;
  /** The installed Mac app whose developer has to have signed the server. */
  bundleId: string;
  /** The app's server folder, which no chat reaches. */
  dir: string;
  /** Whether the address is the directory's, not one a chat set up. */
  isListed: boolean;
  signatures: AppSignatures;
  /** The address the directory or the setup gives. */
  url: string;
};

/** Installs under way, by server folder, which a second start waits on. */
const installing = new Map<string, Promise<BundleRecord | Failure>>();

/** Looks for a newer version under way, by server folder. */
const updating = new Map<string, Promise<void>>();

/**
 * The program of an app's bundle, installed first where it is not here yet.
 * An error says what went wrong in words for the agent.
 */
export async function appBundleProgram({
  signatures = APP_SIGNATURES,
  ...rest
}: Omit<Bundle, "signatures"> & { signatures?: AppSignatures }): Promise<
  Failure | { path: string }
> {
  const bundle: Bundle = { ...rest, signatures };
  const { appName, bundleId, dir, url } = bundle;
  if (signatures.platform !== "darwin") {
    return { error: `${appName}'s own server runs only on a Mac.` };
  }
  const here = await readRecord(dir);
  if (here?.bundleId === bundleId) {
    const program = programPath(dir, here);
    if (await signatures.isSignedBy(program, here.teamId)) {
      const sinceLook = Date.now() - (here.checkedAt ?? 0);
      if (here.url !== url || sinceLook >= LOOK_AGAIN_MS || sinceLook < 0) {
        startUpdate(bundle, here);
      }
      return { path: program };
    }
  }
  const under =
    installing.get(dir) ??
    installNewest(bundle).finally(() => installing.delete(dir));
  installing.set(dir, under);
  const installed = await under;
  if ("error" in installed) {
    return installed;
  }
  return installed.bundleId === bundleId
    ? { path: programPath(dir, installed) }
    : {
        error: `${appName}'s server was being installed from another setup. Try again.`,
      };
}

/** Settles once no newer version of a server is being looked for or installed. */
export async function bundleUpdateSettled(dir: string): Promise<void> {
  await updating.get(dir);
}

function startUpdate(bundle: Bundle, here: BundleRecord): void {
  const { dir } = bundle;
  if (updating.has(dir)) {
    return;
  }
  updating.set(
    dir,
    update(bundle, here)
      .catch(noop)
      .finally(() => updating.delete(dir)),
  );
}

/**
 * Installs a newer version than the one here, where there is one. However it
 * goes, the next look is a day later, so a version that is refused is not
 * downloaded at every start.
 */
async function update(bundle: Bundle, here: BundleRecord): Promise<void> {
  const { dir, url } = bundle;
  const newest = await newestDownload(url);
  const isNewer =
    newest.version === undefined
      ? here.url !== url
      : newest.version !== here.version;
  const installed = isNewer
    ? await install(bundle, newest, here.folder)
    : undefined;
  if (installed === undefined || "error" in installed) {
    await writeRecord(dir, {
      ...here,
      checkedAt: Date.now(),
      updateProblem: installed?.error,
      url,
    });
  }
}

async function installNewest(bundle: Bundle): Promise<BundleRecord | Failure> {
  // Who signed the app is settled before anything is downloaded for it.
  const signer = await signerOfApp(bundle.bundleId, bundle.signatures);
  return "error" in signer
    ? signer
    : install(bundle, await newestDownload(bundle.url));
}

type Download = {
  url: string;
  /** Different for every version. Undefined where it could not be told. */
  version?: string;
};

const GitHubReleaseSchema = z.object({
  assets: z.array(
    z.object({
      browser_download_url: z.string(),
      digest: z.string().nullish(),
      name: z.string(),
    }),
  ),
});

/**
 * Where the newest version of a bundle is. For a file of a GitHub release,
 * whose address names one version, that is the same file of the repository's
 * latest release; for any other address, whatever is there now. The address
 * itself, with no version, where neither can be read.
 */
async function newestDownload(url: string): Promise<Download> {
  const [, repository, file = ""] =
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/(?:download\/[^/]+|latest\/download)\/([^/?#]+)$/i.exec(
      url,
    ) ?? [];
  const signal = AbortSignal.timeout(LOOK_TIMEOUT_MS);
  try {
    if (repository === undefined) {
      const { headers, ok } = await fetch(url, { method: "HEAD", signal });
      const version = headers.get("etag") ?? headers.get("last-modified");
      return ok && version !== null ? { url, version } : { url };
    }
    const response = await fetch(
      `https://api.github.com/repos/${repository}/releases/latest`,
      { headers: { accept: "application/vnd.github+json" }, signal },
    );
    const { assets } = GitHubReleaseSchema.parse(await response.json());
    const bundles = assets.filter(({ browser_download_url }) =>
      isBundleAddress(browser_download_url),
    );
    const named = bundles.filter(
      ({ name }) => withoutVersion(name) === withoutVersion(file),
    );
    const [asset, another] = named.length > 0 ? named : bundles;
    return asset === undefined || another !== undefined
      ? { url }
      : {
          url: asset.browser_download_url,
          version: asset.digest ?? asset.browser_download_url,
        };
  } catch {
    return { url };
  }
}

/** A release file's name with its version taken out, so one file is known from release to release. */
function withoutVersion(name: string): string {
  return name.toLowerCase().replaceAll(/\d+(?:\.\d+)+/g, "");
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

/** Written whole beside the record it replaces, so a stop part way leaves the earlier version in use. */
async function writeRecord(dir: string, record: BundleRecord): Promise<void> {
  const next = path.join(dir, record.folder, `.${RECORD_FILE}`);
  await fs.writeFile(next, JSON.stringify(record));
  await fs.rename(next, path.join(dir, RECORD_FILE));
}

async function install(
  bundle: Bundle,
  from: Download,
  /** The version in use, left in place since a start may have just been given its path. */
  inUse?: string,
): Promise<BundleRecord | Failure> {
  const { appName, bundleId, dir, isListed, signatures, url } = bundle;
  const folder = randomUUID();
  const unpacked = path.join(dir, folder);
  let isInstalled = false;
  try {
    const signer = await signerOfApp(bundleId, signatures);
    if ("error" in signer) {
      return signer;
    }
    await fs.mkdir(unpacked, { recursive: true });
    const zip = ZipPackage.read(await download(from.url));
    const program = programNamedIn(zip);
    // A chat can give any address, so of a bundle from one only what the
    // program may read as data is put beside it.
    const files = await unpack(
      zip,
      unpacked,
      isListed
        ? zip.names()
        : zip
            .names()
            .filter((name) => name === program || name.endsWith(".json")),
    );
    const file = path.join(unpacked, program);
    const stat = await fs.lstat(file).catch(() => undefined);
    if (!stat?.isFile()) {
      return {
        error: `The download from ${new URL(from.url).host} does not have the server it names (${program}).`,
      };
    }
    await fs.chmod(file, 0o755);
    for (const each of [file, ...files.filter((other) => other !== file)]) {
      if (
        (each === file || (await isMachineCode(each))) &&
        !(await signatures.isSignedBy(each, signer.teamId))
      ) {
        return {
          error: `The server downloaded for ${appName} is not signed by ${signer.name}'s developer, so it was not installed. Tell the user; do not look for another copy.`,
        };
      }
    }
    const record: BundleRecord = {
      bundleId,
      checkedAt: Date.now(),
      folder,
      program,
      teamId: signer.teamId,
      url,
      version: from.version,
    };
    await writeRecord(dir, record);
    isInstalled = true;
    await removeOthers(dir, [folder, inUse]);
    return record;
  } catch (error) {
    return {
      error: `Could not install ${appName}'s server: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    if (!isInstalled) {
      await fs.rm(unpacked, { force: true, recursive: true });
    }
  }
}

/** Clears earlier versions, and what a stopped install left. */
async function removeOthers(
  dir: string,
  keep: (string | undefined)[],
): Promise<void> {
  for (const name of await fs.readdir(dir)) {
    if (!keep.includes(name) && name !== RECORD_FILE) {
      await fs
        .rm(path.join(dir, name), { force: true, recursive: true })
        .catch(noop);
    }
  }
}

/** The first bytes of a Mach-O file, for one processor or several. */
const MACHINE_CODE = new Set([
  "cafebabe",
  "cafebabf",
  "cefaedfe",
  "cffaedfe",
  "feedface",
  "feedfacf",
]);

async function isMachineCode(file: string): Promise<boolean> {
  const handle = await fs.open(file);
  try {
    const { buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    return MACHINE_CODE.has(buffer.toString("hex"));
  } finally {
    await handle.close();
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

/** A bundle, held to a size and to https all the way. */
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
 * Writes the named files of a bundle under `dest` and gives their paths, each
 * a plain file whatever the zip says it is, so no link in one leads anywhere.
 * A name that would land outside `dest` refuses the whole bundle.
 */
async function unpack(
  zip: ZipPackage,
  dest: string,
  names: string[],
): Promise<string[]> {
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
  const files: string[] = [];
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
    files.push(file);
  }
  return files;
}
