import { walkFolder } from "@/electron-main/lib/folder-walk";
import { isEmbedImagePath } from "@/shared/obsidian-embeds";
import fs from "node:fs/promises";
import path from "node:path";

// Where a picture or a note a Markdown file links finds itself, as Obsidian
// finds it when the file is in a vault (a folder with `.obsidian/` in it, the
// nearest one above the file): beside the file, from the vault's top, and
// then by its name, or by the end of its path, anywhere in the vault.

/** The most entries one vault's walk reads; a vault of notes is far under it. */
const MAX_VAULT_ENTRIES = 20_000;

/** How old a vault's list of files may be before a file it lacks walks it again. */
const STALE_MS = 2000;

/** How many vaults' files are kept listed. */
const MAX_VAULTS = 4;

/** A vault's files by name, composed and lowercased, each as its path from the vault's top with `/` between the names. */
type FileList = Map<string, string[]>;

/** Each listed vault's files and when they were listed, the most recently used last. */
const lists = new Map<string, { files: Promise<FileList>; listedAt: number }>();

/**
 * The picture `src` names in the Markdown file at `file`: a path from the
 * file's folder (or from the top of the disk, or of the vault, for one that
 * starts with `/`), decoded. Where nothing is found, the path from the file's
 * folder, which the editor shows as not found.
 *
 * In a vault, as Obsidian resolves a link (as Quartz reads it): a path that
 * starts with `./` or `../` is only ever from the file's folder and one that
 * starts with `/` only from the vault's top. Any other is looked for from the
 * file's folder (where Obsidian looks from the vault's top first, the order
 * any other Markdown app has it is kept), then from the vault's top, then
 * among the vault's files whose path ends with it, those under the file's
 * folder first, each group shortest path first and then by name. Last, the
 * vault's attachment folder (`.obsidian/app.json`), where Obsidian puts a
 * picture pasted since the vault was last listed.
 */
export function findImage(at: { file: string; src: string }) {
  return findInVault({ ...at, pictures: true });
}

/**
 * The file `src` names in the Markdown file at `file`, found as `findImage`
 * finds a picture, but of any kind: the note a wikilink names, `Note.md`,
 * anywhere in the vault.
 */
export function findLinked(at: { file: string; src: string }) {
  return findInVault({ ...at, pictures: false });
}

async function findInVault({
  file,
  pictures,
  src,
}: {
  file: string;
  /** Whether only a picture is looked for: any other path is only from the file's folder. */
  pictures: boolean;
  src: string;
}): Promise<string> {
  const folder = path.dirname(file);
  const beside = path.resolve(folder, src);
  if (src.startsWith("/") && (await isFile(src))) {
    return src;
  }
  if (!src.startsWith("/") && (await isFile(beside))) {
    return beside;
  }
  const vault = await vaultOf(folder);
  const target = src.replace(/^\/+/, "");
  if (
    vault === undefined ||
    (pictures && !isEmbedImagePath(target)) ||
    /^\.\.?\//.test(src)
  ) {
    return beside;
  }
  const fromTop = within(vault, target);
  if (fromTop !== undefined && (await isFile(fromTop))) {
    return fromTop;
  }
  if (src.startsWith("/")) {
    return src;
  }
  const noteFolder = path.relative(vault, folder).split(path.sep).join("/");
  const lookUp = async (fresh: boolean) => {
    const found = pickMatch(
      await filesOf(vault, { fresh }),
      target,
      noteFolder,
    );
    const at = found === undefined ? undefined : path.join(vault, found);
    return at !== undefined && (await isFile(at)) ? at : undefined;
  };
  return (
    (await lookUp(false)) ??
    (await inAttachmentFolder(vault, folder, target)) ??
    (await lookUp(true)) ??
    beside
  );
}

/**
 * Of the vault's files, the one `target` names, by Obsidian's rule for a
 * link that is not a path from the vault's top: those whose path is `target`
 * or ends with `/target` (case aside); the ones under `noteFolder` (the
 * linking file's, from the vault's top) before the rest; in each, the
 * shortest path, then the first by name.
 */
function pickMatch(
  files: FileList,
  target: string,
  noteFolder: string,
): string | undefined {
  const wanted = normalized(target);
  const name = wanted.split("/").at(-1) ?? wanted;
  const matches = (files.get(name) ?? []).filter((candidate) => {
    const key = normalized(candidate);
    return key === wanted || key.endsWith(`/${wanted}`);
  });
  const under = (candidate: string) =>
    noteFolder === "" || candidate.startsWith(`${noteFolder}/`);
  const order = (a: string, b: string) =>
    a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  return [
    ...matches.filter(under).toSorted(order),
    ...matches.filter((candidate) => !under(candidate)).toSorted(order),
  ][0];
}

/** A name or path as two spellings of the same one compare: composed and lowercased. */
const normalized = (name: string) => name.normalize("NFC").toLowerCase();

/**
 * The vault's files, listed once and kept, then listed again when one
 * they lack is asked for `STALE_MS` or more after they were listed (`fresh`).
 */
function filesOf(
  vault: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<FileList> {
  const kept = lists.get(vault);
  lists.delete(vault);
  if (kept && !(fresh && Date.now() - kept.listedAt >= STALE_MS)) {
    lists.set(vault, kept);
    return kept.files;
  }
  const files = listFiles(vault);
  lists.set(vault, { files, listedAt: Date.now() });
  for (const old of lists.keys()) {
    if (lists.size <= MAX_VAULTS) {
      break;
    }
    lists.delete(old);
  }
  return files;
}

/**
 * Every file under the vault, by a walk that leaves out names starting
 * with a dot (`.obsidian`, `.git`, `.trash`) and `node_modules`
 * (`walkFolder`), stopping at `MAX_VAULT_ENTRIES`.
 */
async function listFiles(
  vault: string,
  maxEntries = MAX_VAULT_ENTRIES,
): Promise<FileList> {
  const walk = await walkFolder(vault, { maxEntries });
  const byName = new Map<string, string[]>();
  for (const entry of walk?.entries ?? []) {
    if (entry.isFolder) {
      continue;
    }
    const relative = entry.folder
      ? `${entry.folder}/${entry.name}`
      : entry.name;
    const key = normalized(entry.name);
    byName.set(key, [...(byName.get(key) ?? []), relative]);
  }
  return byName;
}

/** The nearest folder at or above `folder` with an `.obsidian` folder in it. */
async function vaultOf(folder: string): Promise<string | undefined> {
  let at = folder;
  for (;;) {
    const stats = await fs
      .stat(path.join(at, ".obsidian"))
      .catch(() => undefined);
    if (stats?.isDirectory()) {
      return at;
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

/**
 * `target` in the folder the vault puts pictures in (`attachmentFolderPath`
 * in `.obsidian/app.json`: a folder from the vault's top, or one from the
 * note's folder when it starts with `./`), when it is there.
 */
async function inAttachmentFolder(
  vault: string,
  noteFolder: string,
  target: string,
): Promise<string | undefined> {
  const settings: unknown = await fs
    .readFile(path.join(vault, ".obsidian", "app.json"), "utf8")
    .then((text): unknown => JSON.parse(text))
    .catch(() => undefined);
  const folder =
    typeof settings === "object" &&
    settings !== null &&
    "attachmentFolderPath" in settings &&
    typeof settings.attachmentFolderPath === "string"
      ? settings.attachmentFolderPath
      : undefined;
  if (folder === undefined) {
    return undefined;
  }
  const base = /^\.(?:\/|$)/.test(folder)
    ? within(vault, path.posix.join(path.relative(vault, noteFolder), folder))
    : within(vault, folder);
  const candidate =
    base === undefined ? undefined : within(base, path.posix.basename(target));
  return candidate !== undefined && (await isFile(candidate))
    ? candidate
    : undefined;
}

/** `relative` from `folder`, or none when it leads out of it. */
function within(folder: string, relative: string): string | undefined {
  const joined = path.resolve(folder, relative);
  return joined === folder || joined.startsWith(folder + path.sep)
    ? joined
    : undefined;
}

function isFile(at: string): Promise<boolean> {
  return fs.stat(at).then(
    (stats) => stats.isFile(),
    () => false,
  );
}
