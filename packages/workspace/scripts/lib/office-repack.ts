import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { constants, createZstdCompress } from "node:zlib";

import { type OfficeArtifact, repackUrl } from "../../src/lib/office/manifest";
import { filesUnder } from "../../src/lib/office/unpack";

/**
 * Packing LibreOffice again with the parts the app never uses left out, as
 * the one file `office` downloads. No file's contents change: each is either
 * in the archive as The Document Foundation (TDF) shipped it, or not there.
 */

/** Where `script:repack-office` puts the archives it makes. */
export const REPACKS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../.tmp/office-repacks",
);

/** Where the mirror keeps a repack, and the one made here that it is copied from. */
export function repackUrls({ repack }: OfficeArtifact): [string, string] {
  return [
    repackUrl(repack),
    pathToFileURL(path.join(REPACKS_DIR, repack.file)).href,
  ];
}

/**
 * What the archive leaves out. `paths` are matched against a file's path in
 * the unpacked build, `/program/soffice.exe` on Windows: the Mac keeps in
 * `Contents/Resources/` what the others keep in `share/`, and its Python and
 * Java files have folders of their own.
 */
const LEFT_OUT: {
  paths: RegExp[];
  what: string;
  /** Why no `office` or `soffice --convert-to` call misses it. */
  why: string;
}[] = [
  {
    // `images_colibre.zip`, the theme LibreOffice falls back to, stays: a
    // sheet's icon sets, and the stand-in for a picture or a sound that isn't
    // there, are drawn from it.
    paths: [/\/config\/images_(?!colibre\.zip$)[^/]+\.zip$/],
    what: "Icon themes, all but the default one",
    why: "other looks for the same pictures, chosen in its options",
  },
  {
    paths: [
      /\/LibreOfficePython\.framework\//,
      /\/program\/python-core-[^/]+\//,
      /\/program\/(?:libpython[^/]+\.so[^/]*|python\d+\.dll)$/,
      /\/(?:program|Resources)\/python(?:\.bin|\.exe)?$/,
      /\/wizards\//,
    ],
    what: "Python and the wizards written in it",
    why: "it runs macros and wizards; the app's profile runs no macros, and every import and export filter is C++ or XSLT",
  },
  {
    paths: [/\/Resources\/java\//, /\/program\/classes\//],
    what: "Java classes",
    why: "used only with a Java the computer has, for Base's old databases and macros",
  },
  {
    paths: [/\/extensions\/(?:nlpsolver|wiki-publisher)\//],
    what: "The equation solver and wiki publisher",
    why: "extensions in Java, started from a menu",
  },
  {
    // `dict-de/hyph_de_DE.dic` stays: a document that hyphenates breaks its
    // lines by it.
    paths: [
      /\/extensions\/dict-[^/]+\/(?:.+\/)?[^/]+\.(?:aff|dat|idx)$/,
      /\/extensions\/dict-[^/]+\/(?:.+\/)?(?!hyph)[^/]+\.dic$/,
    ],
    what: "Spelling dictionaries and thesauruses",
    why: "spelling is marked on screen, never in a converted file",
  },
  {
    paths: [/\/help\//, /\/gallery\//],
    what: "Help pages and the clip art gallery",
    why: "opened from a menu",
  },
  {
    // `template/common/internal/html.oth` stays: an HTML document opens on it.
    paths: [/\/template\/(?!common\/internal\/)/],
    what: "Document templates",
    why: "offered when a person starts a document",
  },
  {
    // The words LibreOffice writes into a document stay, with the
    // `Langpack-*.xcd` that says a language is there: on a German Windows a
    // sheet's footer says "Seite 1", and its `#N/A` is `#NV`. They are Calc's,
    // Writer's, Impress's, charts', formulas' and the Office formats' (`oox`).
    paths: [
      /\/program\/resource\/(?!common\/).+\/(?!(?:chart|for|oox|sc|sd|sw)\.mo$)[^/]+$/,
      /\/share\/registry\/res\/(?:fcfg_langpack|registry)_(?!en-US\.)/,
    ],
    what: "Windows' translations of the menus",
    why: "shown in windows and dialogs; the words written into a document are in the files that stay",
  },
  {
    paths: [/^\/System(?:64)?\//],
    what: "Visual C++ runtimes for other processors",
    why: "what this build's programs load is moved beside them (`settleMsiImage`)",
  },
  {
    paths: [/\/Contents\/PlugIns\//, /\/Contents\/Library\/Spotlight\//],
    what: "The Mac's Quick Look and Spotlight plug-ins",
    why: "macOS loads them for Finder, and the app wants none registered",
  },
];

/**
 * What the archive says of itself, as the one file in it TDF didn't ship:
 * LibreOffice's license asks that whoever gets the programs is told where
 * their source is.
 */
export const SOURCE_NOTE_FILE = "SOURCE.txt";

export function sourceNote(original: string, version: string): string {
  return `${[
    `LibreOffice ${version}, built and released by The Document Foundation (TDF) as ${original}:`,
    `https://downloadarchive.documentfoundation.org/libreoffice/old/${version}/`,
    "",
    "Instrument packed it again with these parts left out:",
    ...LEFT_OUT.map(({ what }) => `- ${what}`),
    "Every other file is as TDF released it. Instrument is not affiliated with TDF.",
    "",
    "LibreOffice is under the Mozilla Public License 2.0, and parts of it are under other licenses. LICENSE (license.txt on Windows), LICENSE.html and NOTICE, in the folders beside this file, have them all.",
    "",
    "Its source:",
    `https://download.documentfoundation.org/libreoffice/src/${version.split(".").slice(0, 3).join(".")}/`,
    `https://downloadarchive.documentfoundation.org/libreoffice/old/${version}/src/`,
    "The source of the libraries it is built with, named in its download.lst:",
    "https://dev-www.libreoffice.org/src/",
  ].join("\n")}\n`;
}

/** Whether the archive leaves a file out. */
export function isLeftOut(file: string): boolean {
  return LEFT_OUT.some(({ paths }) =>
    paths.some((each) => each.test(`/${file}`)),
  );
}

type Entry = {
  /** Its path from the build's folder, with forward slashes. */
  file: string;
  isExecutable: boolean;
  /** Where it points, for a symbolic link. */
  link?: string;
};

/** Every file and link under `root`, sorted by path the same on every computer. */
export async function buildEntries(root: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const entry of await filesUnder(root)) {
    const full = path.join(entry.parentPath, entry.name);
    const file = path.relative(root, full).split(path.sep).join("/");
    if (entry.isSymbolicLink()) {
      entries.push({
        file,
        isExecutable: false,
        link: await fs.readlink(full),
      });
    } else if (entry.isFile()) {
      const { mode } = await fs.stat(full);
      entries.push({ file, isExecutable: (mode & 0o111) !== 0 });
    }
  }
  return entries.sort((a, b) => (a.file < b.file ? -1 : 1));
}

/**
 * One date for every file, since each unpacker sets its own: `msiexec`
 * writes the computer's time zone into them.
 */
const MODIFIED = Date.UTC(2000, 0, 1) / 1000;

/**
 * A `ustar` header. Names are ASCII and fit its two fields (100 characters,
 * and 155 for the folders before them); one that doesn't stops the pack.
 */
function tarHeader(entry: Entry, size: number): Buffer {
  const header = Buffer.alloc(512);
  let name = entry.file;
  let prefix = "";
  if (name.length > 100) {
    const cut = name.indexOf("/", name.length - 101);
    prefix = name.slice(0, cut);
    name = name.slice(cut + 1);
  }
  if (
    name === "" ||
    name.length > 100 ||
    prefix.length > 155 ||
    (entry.link?.length ?? 0) > 100 ||
    !/^[\x20-\x7e]+$/.test(`${entry.file}${entry.link ?? ""}`)
  ) {
    throw new Error(`${entry.file} does not fit a tar header`);
  }
  const octal = (value: number, length: number) =>
    `${value.toString(8).padStart(length - 1, "0")}\0`;
  header.write(name, 0, "latin1");
  header.write(octal(entry.isExecutable ? 0o755 : 0o644, 8), 100, "latin1");
  header.write(octal(0, 8), 108, "latin1");
  header.write(octal(0, 8), 116, "latin1");
  header.write(octal(size, 12), 124, "latin1");
  header.write(octal(MODIFIED, 12), 136, "latin1");
  header.write("        ", 148, "latin1");
  header.write(entry.link === undefined ? "0" : "2", 156, "latin1");
  header.write(entry.link ?? "", 157, "latin1");
  header.write("ustar\x0000", 257, "latin1");
  header.write(prefix, 345, "latin1");
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${octal(sum, 7)} `, 148, "latin1");
  return header;
}

/** The `tar`, a whole file to a chunk, so its bytes never depend on how a disk reads. */
async function* tarOf(root: string, entries: readonly Entry[]) {
  for (const entry of entries) {
    const content =
      entry.link === undefined
        ? await fs.readFile(path.join(root, entry.file))
        : Buffer.alloc(0);
    yield tarHeader(entry, content.length);
    yield content;
    yield Buffer.alloc((512 - (content.length % 512)) % 512);
  }
  yield Buffer.alloc(1024);
}

/**
 * As small as zstd goes with the 128 MB window every reader takes unasked.
 * Another zstd may write other bytes for the same files, so the pin is good
 * only with the one in `.node-version`'s Node.
 */
const ZSTD_PARAMS = {
  [constants.ZSTD_c_compressionLevel]: 22,
  [constants.ZSTD_c_enableLongDistanceMatching]: 1,
  [constants.ZSTD_c_windowLog]: 27,
};

/** Packs `entries` of `root` into `archive`. The same files give the same bytes. */
export async function pack(
  root: string,
  entries: readonly Entry[],
  archive: string,
): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let bytes = 0;
  await pipeline(
    Readable.from(tarOf(root, entries), { objectMode: false }),
    createZstdCompress({ params: ZSTD_PARAMS }),
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        bytes += chunk.length;
        done(null, chunk);
      },
    }),
    createWriteStream(archive),
  );
  return { bytes, sha256: hash.digest("hex") };
}

/**
 * How `unpacked` differs from the files of `original` that `entries` names: a
 * file missing, added, with other contents, or no longer a program. Empty
 * when each is as it was.
 */
export async function differences(
  original: string,
  entries: readonly Entry[],
  unpacked: string,
): Promise<string[]> {
  const found = new Map(
    (await buildEntries(unpacked)).map((entry) => [entry.file, entry]),
  );
  const problems: string[] = [];
  for (const entry of entries) {
    const other = found.get(entry.file);
    found.delete(entry.file);
    if (!other) {
      problems.push(`${entry.file} is missing`);
    } else if (
      other.link !== entry.link ||
      other.isExecutable !== entry.isExecutable ||
      (entry.link === undefined &&
        (await sha256Of(path.join(original, entry.file))) !==
          (await sha256Of(path.join(unpacked, entry.file))))
    ) {
      problems.push(`${entry.file} differs`);
    }
  }
  return [
    ...problems,
    ...[...found.keys()].map((file) => `${file} was not in the original`),
  ];
}

export async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await fs.open(file, "r");
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      // A stream of a file opened with no encoding gives buffers.
      hash.update(chunk as Buffer);
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}

/**
 * The hyphenation files a build's dictionaries name (`dictionaries.xcu`'s
 * `DICT_HYPH` entries), by path. Each has to be in the archive, whatever its
 * language calls it.
 */
export async function hyphenationFiles(
  root: string,
  entries: readonly Entry[],
): Promise<string[]> {
  const files: string[] = [];
  for (const { file } of entries) {
    if (!/\/extensions\/dict-[^/]+\/dictionaries\.xcu$/.test(file)) {
      continue;
    }
    const xml = await fs.readFile(path.join(root, file), "utf8");
    for (const node of xml.split(/<node\b/).slice(1)) {
      if (!/<value>\s*DICT_HYPH\s*<\/value>/.test(node)) {
        continue;
      }
      for (const [, name = ""] of node.matchAll(/%origin%\/([^\s<]+)/g)) {
        files.push(path.posix.join(path.posix.dirname(file), name));
      }
    }
  }
  return files;
}
