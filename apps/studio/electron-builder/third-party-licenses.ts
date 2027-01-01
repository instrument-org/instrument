// Writes the license texts of the native programs and WebAssembly the app
// ships into a `licenses/` folder under the packaged app's resources, with a
// README.txt that names each one, its version and license, and for GPL
// programs where their source lives upstream. Settings › General › About opens
// the folder.
//
// Texts come from the package that ships each program wherever it carries
// them. Where it does not, they are kept under `apps/studio/licenses/<id>/`,
// taken from the upstream tag of the version in use, and pinned to that
// version: a dependency bump that moves the program fails packaging until the
// texts and source pointers are refreshed.
//
// Loaded as TS directly: electron-builder runs configs through jiti, so no
// separate compile step is needed.

import { APP_NAME } from "@instrument-org/shared";
import {
  SPEECH_MODEL,
  SPEECH_VOICES_SOURCE,
} from "@instrument-org/workspace/speech-release";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { ElectronPlatform } from "./paths";

import SCRIPTS from "../src/electron-main/browser-view/content-blocking-scripts.json";
import { SCRIPTS_FOLDER } from "../src/electron-main/browser-view/content-blocking-sources";
import { DARKLINE_VERSION } from "./darkline-release";
import { FFMPEG_RELEASE, FFMPEG_VERSION } from "./ffmpeg-release";
import { GAWK_RELEASE, GAWK_VERSION } from "./gawk-release";
import { SED_RELEASE, SED_VERSION } from "./sed-release";
import { THIRD_PARTY_NOTICES_FILE_NAME } from "./third-party-notices";
import { enginePackage } from "./verify-dictation-engine";

const STUDIO_DIR = path.resolve(import.meta.dirname, "..");
const PACKAGE_ROOTS = {
  studio: STUDIO_DIR,
  workspace: path.resolve(STUDIO_DIR, "../../packages/workspace"),
};

/** Texts the shipping packages do not carry, under `licenses/<component id>/`. */
const CHECKED_IN_LICENSES_DIR = path.join(STUDIO_DIR, "licenses");

// The upstream versions the checked-in texts and source pointers were taken
// for. Each is compared with what is installed when the app is packaged.
const DUGITE_NATIVE_TAG = "v2.56.1";
const GIT_TAG = "v2.56.1";
const MINGIT_TAG = "v2.56.1.windows.1";
const VSCODE_RIPGREP_VERSION = "1.18.0";
const RIPGREP_TAG = "15.0.0";
const JQ_VERSION = "1.8.2";
const UV_VERSION = "0.13.17";
const DARKLINE_TEXTS_VERSION = "1.6.1";
const SPEECH_TEXTS_REVISION = "a924866d9e6e2ad91fc3c797d3ef28587f021026";

type PackageJson = { version: string };

/** A file copied from where the component comes from, renamed where `to` is set. */
type LicenseFile = string | { from: string; to: string };

export type ThirdPartyComponent = {
  /** Folder name under `licenses/`. */
  id: string;
  license: (platform: ElectronPlatform) => string;
  name: string;
  /** Where the component's own license files and version are read from. */
  origin:
    | { dir: string }
    | { from: keyof typeof PACKAGE_ROOTS; package: string };
  /** License files copied from the origin folder; a folder is copied whole. */
  files: LicenseFile[];
  /** Texts kept under `licenses/<id>/`. */
  checkedIn?: string[];
  /**
   * The upstream version the checked-in texts and source pointers were taken
   * for. When `installed` reads a different one, packaging fails.
   */
  pin?: { installed: (originDir: string) => string; version: string };
  /**
   * Paths under `app.asar.unpacked` this component covers, matched as
   * prefixes. Every native program and WebAssembly module there has to be
   * covered by one (verify-licenses.ts).
   */
  ships: string[];
  /** The platforms it ships on; every platform when left out. */
  platforms?: ElectronPlatform[];
  /** For a GPL program, where its source and build recipe live upstream. */
  source?: (platform: ElectronPlatform) => string[];
  version: (originDir: string) => string;
};

function packageVersion(dir: string) {
  const { version } = JSON.parse(
    readFileSync(path.join(dir, "package.json"), "utf8"),
  ) as PackageJson; // The package's own manifest, which always names a version.
  return version;
}

/** The dugite-native release dugite downloads its git build from, e.g. `v2.56.0-2`. */
function dugiteGitTag(dugiteDir: string) {
  const embedded = readFileSync(
    path.join(dugiteDir, "script", "embedded-git.json"),
    "utf8",
  );
  const tag = /\/releases\/download\/(v[^/]+)\//.exec(embedded)?.[1];
  if (!tag) {
    throw new Error(
      `Could not read the git version from ${dugiteDir}/script/embedded-git.json`,
    );
  }
  return tag;
}

/** The jq and SQLite releases scripts/download-data-tools.ts vendored, from its marker. */
function dataToolVersions(dir: string) {
  const [jq = "", sqlite = ""] = readFileSync(
    path.join(dir, ".version"),
    "utf8",
  ).split(" ");
  return { jq, sqlite };
}

/** The uv release scripts/download-uv.ts vendored, from its marker. */
function uvVersion(dir: string) {
  return (
    readFileSync(path.join(dir, ".version"), "utf8").trim().split("-")[0] ?? ""
  );
}

export const THIRD_PARTY_COMPONENTS: ThirdPartyComponent[] = [
  {
    // Vendored by scripts/download-ffmpeg.ts, whose archive carries the
    // license text and a BUILDINFO.txt naming what it was built from.
    files: ["licenses", "BUILDINFO.txt"],
    id: "ffmpeg",
    // Every build is configured `--enable-gpl --enable-version3`.
    license: () => "GPL-3.0-or-later",
    name: "FFmpeg (ffmpeg and ffprobe)",
    origin: { dir: path.join(STUDIO_DIR, "resources", "ffmpeg") },
    ships: ["resources/ffmpeg/"],
    source: (platform) => [
      `Binaries: the instrument-org/ffmpeg-build ${FFMPEG_RELEASE} release, https://github.com/instrument-org/ffmpeg-build/releases/tag/${FFMPEG_RELEASE}`,
      `Build recipe: https://github.com/instrument-org/ffmpeg-build/tree/${FFMPEG_RELEASE}, which builds ${platformFfmpegBuilder(platform)}`,
      `FFmpeg ${FFMPEG_VERSION} source: https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz (tag n${FFMPEG_VERSION}, https://github.com/FFmpeg/FFmpeg/tree/n${FFMPEG_VERSION})`,
    ],
    version: () => `${FFMPEG_VERSION}, from ffmpeg-build ${FFMPEG_RELEASE}`,
  },
  {
    // Vendored by scripts/download-7zip.ts with the release's own
    // License.txt and readme.txt beside the program.
    files: ["License.txt", "readme.txt"],
    id: "7zip",
    license: () =>
      "LGPL-2.1-or-later, with the unRAR license restriction for some code; BSD-3-Clause and BSD-2-Clause for some code",
    name: "7-Zip",
    origin: { dir: path.join(STUDIO_DIR, "resources", "7zip") },
    ships: ["resources/7zip/"],
    source: () => {
      const release =
        readFileSync(
          path.join(STUDIO_DIR, "resources", "7zip", ".version"),
          "utf8",
        ).split(" ")[0] ?? "";
      return [
        `Binaries: the official ip7z/7zip ${release} release, https://github.com/ip7z/7zip/releases/tag/${release}`,
        `Source: the same release's 7z${release.replace(".", "")}-src.tar.xz, and https://github.com/ip7z/7zip/tree/${release}`,
      ];
    },
    version: (dir) =>
      readFileSync(path.join(dir, ".version"), "utf8").trim().split(" ")[0] ??
      "",
  },
  {
    // Vendored by scripts/download-data-tools.ts. The text is the GPL's own.
    checkedIn: ["COPYING.gawk"],
    files: [],
    id: "gawk",
    license: () => "GPL-3.0-or-later",
    name: "GNU awk (gawk)",
    origin: { dir: path.join(STUDIO_DIR, "resources", "data-tools") },
    ships: ["resources/data-tools/gawk"],
    source: () => [
      `Binaries: the instrument-org/gawk-build ${GAWK_RELEASE} release, https://github.com/instrument-org/gawk-build/releases/tag/${GAWK_RELEASE}`,
      `Build recipe and patches: https://github.com/instrument-org/gawk-build/tree/${GAWK_RELEASE}`,
      `gawk ${GAWK_VERSION} source: https://ftp.gnu.org/gnu/gawk/gawk-${GAWK_VERSION}.tar.xz`,
    ],
    version: () => `${GAWK_VERSION}, from gawk-build ${GAWK_RELEASE}`,
  },
  {
    // Vendored by scripts/download-data-tools.ts. The text is the GPL's own.
    checkedIn: ["COPYING.sed"],
    files: [],
    id: "sed",
    license: () => "GPL-3.0-or-later",
    name: "GNU sed",
    origin: { dir: path.join(STUDIO_DIR, "resources", "data-tools") },
    ships: ["resources/data-tools/sed"],
    source: () => [
      `Binaries: the instrument-org/sed-build ${SED_RELEASE} release, https://github.com/instrument-org/sed-build/releases/tag/${SED_RELEASE}`,
      `Build recipe and patches: https://github.com/instrument-org/sed-build/tree/${SED_RELEASE}`,
      `sed ${SED_VERSION} source: https://ftp.gnu.org/gnu/sed/sed-${SED_VERSION}.tar.xz`,
    ],
    version: () => `${SED_VERSION}, from sed-build ${SED_RELEASE}`,
  },
  {
    // Vendored by scripts/download-data-tools.ts. The text is jq's license and
    // those of the code it contains, the repository's at the release's tag.
    checkedIn: ["COPYING.jq"],
    files: [],
    id: "data-tools",
    license: (platform) =>
      `MIT, with ICU, BSD and other permissive licenses for some code${platform === "win32" ? " (jq); public domain (SQLite)" : ""}`,
    name: "jq, and on Windows SQLite (sqlite3)",
    origin: { dir: path.join(STUDIO_DIR, "resources", "data-tools") },
    pin: {
      installed: (dir) => dataToolVersions(dir).jq,
      version: JQ_VERSION,
    },
    ships: ["resources/data-tools/jq", "resources/data-tools/sqlite3"],
    version: (dir) => {
      const { jq, sqlite } = dataToolVersions(dir);
      return `jq ${jq}, SQLite ${sqlite}`;
    },
  },
  {
    checkedIn: ["COPYING"],
    files: [{ from: "LICENSE", to: "LICENSE.dugite" }],
    id: "git",
    license: () => "GPL-2.0-only",
    name: "Git",
    origin: { from: "studio", package: "dugite" },
    pin: { installed: dugiteGitTag, version: DUGITE_NATIVE_TAG },
    ships: ["node_modules/dugite/git/"],
    source: (platform) => [
      `Build recipe: dugite-native ${DUGITE_NATIVE_TAG}, https://github.com/desktop/dugite-native/tree/${DUGITE_NATIVE_TAG}`,
      platform === "win32"
        ? `Windows build: Git for Windows MinGit ${MINGIT_TAG}, https://github.com/git-for-windows/git/releases/tag/${MINGIT_TAG}`
        : `Git source: https://github.com/git/git/tree/${GIT_TAG}`,
    ],
    version: (dir) =>
      `${dugiteGitTag(dir).slice(1)}, from dugite ${packageVersion(dir)}`,
  },
  {
    checkedIn: ["COPYING", "LICENSE-MIT", "UNLICENSE"],
    files: [{ from: "LICENSE", to: "LICENSE.vscode-ripgrep" }],
    id: "ripgrep",
    license: () => "MIT OR Unlicense",
    name: "ripgrep (rg)",
    origin: { from: "studio", package: "@vscode/ripgrep" },
    pin: { installed: packageVersion, version: VSCODE_RIPGREP_VERSION },
    ships: ["node_modules/@vscode/ripgrep"],
    version: (dir) =>
      `${RIPGREP_TAG}, from @vscode/ripgrep ${packageVersion(dir)}`,
  },
  {
    // Vendored by scripts/download-uv.ts. The texts are the repository's at
    // the release's tag, since the Windows archive carries none.
    checkedIn: ["LICENSE-APACHE", "LICENSE-MIT"],
    files: [],
    id: "uv",
    license: () => "MIT OR Apache-2.0",
    name: "uv",
    origin: { dir: path.join(STUDIO_DIR, "resources", "uv") },
    pin: { installed: uvVersion, version: UV_VERSION },
    ships: ["resources/uv/"],
    version: uvVersion,
  },
  {
    // Vendored by scripts/download-darkline.ts. The texts are the repository's
    // at the release's tag, since its archives carry none.
    checkedIn: ["LICENSE-APACHE", "LICENSE-MIT"],
    files: [],
    id: "darkline",
    license: () => "MIT OR Apache-2.0",
    name: "Darkline",
    origin: { dir: path.join(STUDIO_DIR, "resources", "darkline") },
    pin: { installed: () => DARKLINE_VERSION, version: DARKLINE_TEXTS_VERSION },
    ships: ["resources/darkline/"],
    version: () => DARKLINE_VERSION,
  },
  {
    files: ["LICENSE.md"],
    id: "mxc",
    license: () => "MIT",
    name: "MXC launcher (wxc-exec)",
    // Vendored on Windows by scripts/download-mxc.ts, which writes the version
    // marker and the license text beside the launcher.
    origin: { dir: path.join(STUDIO_DIR, "resources", "mxc") },
    platforms: ["win32"],
    ships: ["resources/mxc/"],
    version: (dir) =>
      readFileSync(path.join(dir, ".version"), "utf8").trim().split(" ")[0] ??
      "",
  },
  {
    files: ["licenses"],
    id: "uutils",
    license: () =>
      "MIT (coreutils, findutils, grep); MIT OR Apache-2.0 (diffutils)",
    name: "uutils (coreutils, findutils' xargs, diffutils' cmp, grep)",
    // Vendored by scripts/download-uutils.ts, which writes the license texts
    // of every archive it took and the versions beside the binaries.
    origin: { dir: path.join(STUDIO_DIR, "resources", "uutils") },
    ships: ["resources/uutils/"],
    version: (dir) => readFileSync(path.join(dir, ".versions"), "utf8").trim(),
  },
  {
    files: ["LICENSE"],
    id: "pnpm",
    license: () => "MIT",
    name: "pnpm",
    origin: { from: "studio", package: "pnpm" },
    ships: ["node_modules/pnpm/"],
    version: packageVersion,
  },
  {
    // The binary carries axe-core for its accessibility audit, whose texts
    // the package ships beside the Rust source that embeds it.
    files: [
      "LICENSE",
      {
        from: "cli/src/native/a11y/LICENSE-axe-core.txt",
        to: "LICENSE-axe-core.txt",
      },
      {
        from: "cli/src/native/a11y/LICENSE-axe-core-THIRD-PARTY.txt",
        to: "LICENSE-axe-core-THIRD-PARTY.txt",
      },
    ],
    id: "agent-browser",
    license: () => "Apache-2.0 AND MPL-2.0",
    name: "agent-browser",
    origin: { from: "workspace", package: "agent-browser" },
    ships: ["node_modules/agent-browser/", "node_modules/@agent-browser/"],
    version: packageVersion,
  },
  {
    files: ["LICENSE", "NOTICE.md"],
    id: "embedpdf",
    license: () => "Apache-2.0",
    name: "EmbedPDF engine (@embedpdf/engine-runtime-wasm32)",
    origin: { from: "studio", package: "@embedpdf/engine-runtime-wasm32" },
    ships: ["resources/vendor/embedpdf.wasm"],
    version: packageVersion,
  },
  {
    files: ["LICENSE", "LICENSE.pdfium"],
    id: "pdfium",
    license: () => "MIT AND BSD-3-Clause",
    name: "PDFium (@embedpdf/pdfium)",
    origin: { from: "studio", package: "@embedpdf/pdfium" },
    ships: ["resources/vendor/pdfium.wasm"],
    version: packageVersion,
  },
  {
    files: ["LICENSE-APACHE", "LICENSE-MIT", "THIRD_PARTY_LICENSES.md"],
    id: "phonon-tts",
    license: () => "MIT OR Apache-2.0",
    name: "Phonon speech engine (phonon-tts)",
    origin: { from: "studio", package: "phonon-tts" },
    ships: ["resources/vendor/speech.wasm"],
    version: packageVersion,
  },
  {
    // Not in the app, which downloads them (the workspace package's
    // `speech/download.ts`). The text is the model's own, which the voices
    // share, and is downloaded beside them too.
    checkedIn: ["LICENSE"],
    files: [],
    id: "phonon-model",
    license: () => "Apache-2.0",
    name: "Phonon speech model and voices, by Gradium, downloaded to read aloud",
    origin: { dir: path.join(CHECKED_IN_LICENSES_DIR, "phonon-model") },
    pin: {
      installed: () => SPEECH_MODEL.revision,
      version: SPEECH_TEXTS_REVISION,
    },
    ships: [],
    source: () => [
      `Model: https://huggingface.co/${SPEECH_MODEL.repository}/tree/${SPEECH_MODEL.revision}`,
      `Voices: https://huggingface.co/${SPEECH_VOICES_SOURCE.repository}/tree/${SPEECH_VOICES_SOURCE.revision}`,
    ],
    version: () => SPEECH_MODEL.revision.slice(0, 12),
  },
  {
    // The package carries the notices of what its WebAssembly bundles, but
    // not its own license file; that text is the repository's.
    checkedIn: ["LICENSE"],
    files: [
      { from: "dist/OfficeArt-NOTICES.txt", to: "OfficeArt-NOTICES.txt" },
      { from: "dist/Office-Font-Licenses.txt", to: "Office-Font-Licenses.txt" },
    ],
    id: "react-docx",
    license: () => "MIT",
    name: "@extend-ai/react-docx",
    origin: { from: "studio", package: "@extend-ai/react-docx" },
    ships: ["resources/vendor/docx.wasm"],
    version: packageVersion,
  },
  {
    files: [
      "LICENSE",
      "THIRD_PARTY_NOTICES.md",
      "THIRD_PARTY_LICENSES",
      { from: "dist/Office-Font-Licenses.txt", to: "Office-Font-Licenses.txt" },
    ],
    id: "react-pptx",
    license: () => "MIT",
    name: "@extend-ai/react-pptx",
    origin: { from: "studio", package: "@extend-ai/react-pptx" },
    ships: ["resources/vendor/pptx.wasm"],
    version: packageVersion,
  },
  {
    // The wasm shipped is the package's own build of Duke sheets, whose
    // license it carries beside its bundle.
    files: [
      "LICENSE",
      { from: "dist/duke-sheets-LICENSE.txt", to: "duke-sheets-LICENSE.txt" },
    ],
    id: "react-xlsx",
    license: () => "MIT",
    name: "@extend-ai/react-xlsx",
    origin: { from: "studio", package: "@extend-ai/react-xlsx" },
    ships: ["resources/vendor/xlsx.wasm"],
    version: packageVersion,
  },
  {
    // The package names no license file; SQLite itself is public domain.
    checkedIn: ["LICENSE.txt"],
    files: [],
    id: "sqlite",
    license: () => "blessing",
    name: "SQLite (@sqlite.org/sqlite-wasm)",
    origin: { from: "studio", package: "@sqlite.org/sqlite-wasm" },
    ships: ["resources/vendor/sqlite3.wasm"],
    version: packageVersion,
  },
  {
    // The Windows installer and updater's SDK. The package names no license
    // file; the text is the repository's.
    checkedIn: ["LICENSE"],
    files: [],
    id: "velopack",
    license: () => "MIT",
    name: "Velopack (velopack)",
    origin: { from: "studio", package: "velopack" },
    ships: ["node_modules/velopack/"],
    version: packageVersion,
  },
  {
    // The FFI library the speech engine is called through, and Windows'
    // foreground window read, with its addon in the platform package beside it.
    files: ["LICENSE.txt"],
    id: "koffi",
    license: () => "MIT",
    name: "Koffi (koffi)",
    origin: { from: "studio", package: "koffi" },
    ships: ["node_modules/koffi/", "node_modules/@koromix/"],
    version: packageVersion,
  },
  {
    // The platform package beside this one carries the libraries and the
    // texts of what they are built from.
    files: [
      {
        from: `../${enginePackage(process.platform, process.arch)}/licenses`,
        to: "libraries",
      },
      "LICENSE",
    ],
    id: "transcribe-cpp",
    license: () => "MIT",
    name: "transcribe.cpp (transcribe-cpp), with ggml, miniz and Silero VAD",
    origin: { from: "studio", package: "transcribe-cpp" },
    // The speech detector is weights alone, under the Silero VAD text.
    ships: ["node_modules/@transcribe-cpp/", "resources/silero-vad-v6.2.gguf"],
    version: packageVersion,
  },
  {
    // Not in the app, as the three after it: dictation downloads them when
    // asked. Whoever passes them on includes the license and the notice.
    checkedIn: ["LICENSE", "NOTICE"],
    files: [],
    id: "parakeet",
    license: () => "NVIDIA Open Model License",
    name: "Parakeet Unified English 0.6B, the speech model dictation downloads for English",
    origin: { from: "studio", package: "transcribe-cpp" },
    ships: [],
    version: () => "0.6B, 8-bit, for transcribe.cpp",
  },
  {
    checkedIn: ["LICENSE", "NOTICE"],
    files: [],
    id: "parakeet-v3",
    license: () => "CC-BY-4.0",
    name: "Parakeet TDT 0.6B v3, the speech model dictation downloads for other European languages",
    origin: { from: "studio", package: "transcribe-cpp" },
    ships: [],
    version: () => "0.6B v3, 8-bit, for transcribe.cpp",
  },
  {
    checkedIn: ["LICENSE", "NOTICE"],
    files: [],
    id: "qwen3-asr",
    license: () => "Apache-2.0",
    name: "Qwen3-ASR 0.6B, the speech model dictation downloads for Hindi",
    origin: { from: "studio", package: "transcribe-cpp" },
    ships: [],
    version: () => "0.6B, 8-bit, for transcribe.cpp",
  },
  {
    checkedIn: ["LICENSE", "NOTICE"],
    files: [],
    id: "whisper",
    license: () => "MIT",
    name: "Whisper large-v3-turbo, the speech model dictation downloads for Japanese and Auto-detect",
    origin: { from: "studio", package: "transcribe-cpp" },
    ships: [],
    version: () => "large-v3-turbo, 8-bit, for transcribe.cpp",
  },
  {
    // Source files ported into src/dictation-engine, each naming where from.
    checkedIn: ["LICENSE"],
    files: [],
    id: "hex",
    license: () => "MIT",
    name: "Hex, parts of its live dictation",
    origin: { from: "studio", package: "transcribe-cpp" },
    ships: [],
    source: () => ["https://github.com/anomalyco/hex"],
    version: () => "4f97c66",
  },
  {
    files: ["LICENSE"],
    id: "tailwindcss-browser",
    license: () => "MIT",
    name: "@tailwindcss/browser",
    origin: { from: "studio", package: "@tailwindcss/browser" },
    ships: ["resources/tailwind-browser.js"],
    version: packageVersion,
  },
  {
    // Not in the app: the in-app browser downloads them, from the copy we host
    // or from Ghostery (content-blocking.ts). `content-blocking-scripts:update`
    // writes both texts, which are also beside the hosted copy.
    checkedIn: ["LICENSE.txt", "SOURCE.txt"],
    files: [],
    id: SCRIPTS_FOLDER,
    license: () => "GPL-3.0-or-later",
    name: "uBlock Origin's scripts, downloaded to block ads in the in-app browser",
    origin: { dir: path.join(CHECKED_IN_LICENSES_DIR, SCRIPTS_FOLDER) },
    ships: [],
    source: () => [
      `${SCRIPTS_FOLDER}/SOURCE.txt names the file and the uBlock Origin commit it was built from.`,
    ],
    version: () => `Ghostery's build of ${SCRIPTS.date}`,
  },
];

function platformFfmpegBuilder(platform: ElectronPlatform) {
  return platform === "darwin"
    ? "macOS with markus-perl/ffmpeg-build-script (https://github.com/markus-perl/ffmpeg-build-script) at the commit its versions.env names."
    : "Linux and Windows with BtbN/FFmpeg-Builds (https://github.com/BtbN/FFmpeg-Builds) at the commit and images its versions.env names.";
}

/**
 * A package's folder, found the way Node finds a bare specifier but without
 * its `exports` map, which hides `package.json` in several of these.
 */
function findPackageDir(fromDir: string, name: string) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) {
      return realpathSync(candidate);
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not find the ${name} package from ${fromDir}`);
    }
    dir = parent;
  }
}

function originDir(origin: ThirdPartyComponent["origin"]) {
  return "dir" in origin
    ? origin.dir
    : findPackageDir(PACKAGE_ROOTS[origin.from], origin.package);
}

type LicenseEntry = {
  folder: string;
  license: string;
  name: string;
  source: string[];
  version: string;
};

/** The README.txt that heads the folder: one section per component. */
function renderLicenseIndex(entries: LicenseEntry[]) {
  const rule = "-".repeat(72);
  const sections = entries.map((entry) =>
    [
      rule,
      entry.name,
      `Version:  ${entry.version}`,
      `License:  ${entry.license}`,
      `Texts:    ${entry.folder}/`,
      ...(entry.source.length > 0
        ? ["Source:", ...entry.source.map((line) => `  ${line}`)]
        : []),
    ].join("\n"),
  );
  return [
    `Third-party software in ${APP_NAME}`,
    "",
    `${APP_NAME} includes the programs below, each under its own license. The`,
    "folder named under each one holds its license texts.",
    `${THIRD_PARTY_NOTICES_FILE_NAME} lists the open source JavaScript packages`,
    `${APP_NAME} includes, with their licenses. Electron and Chromium's notices`,
    "ship with the app as LICENSE.electron.txt and LICENSES.chromium.html.",
    "",
    ...sections.flatMap((section) => [section, ""]),
  ].join("\n");
}

/**
 * Write `licenses/` at `outDir`, replacing what is there. Throws when a
 * component's license file is missing or its checked-in texts were taken for
 * another version than the one installed.
 */
export function writeThirdPartyLicenses({
  checkedInDir = CHECKED_IN_LICENSES_DIR,
  components = THIRD_PARTY_COMPONENTS,
  outDir,
  platformName,
  resolveOrigin = originDir,
}: {
  checkedInDir?: string;
  components?: ThirdPartyComponent[];
  outDir: string;
  platformName: ElectronPlatform;
  resolveOrigin?: (origin: ThirdPartyComponent["origin"]) => string;
}) {
  rmSync(outDir, { force: true, recursive: true });
  mkdirSync(outDir, { recursive: true });

  const shipped = components.filter(
    (component) =>
      component.platforms === undefined ||
      component.platforms.includes(platformName),
  );
  const entries = shipped.map((component): LicenseEntry => {
    const dir = resolveOrigin(component.origin);
    const target = path.join(outDir, component.id);
    mkdirSync(target, { recursive: true });

    if (component.pin) {
      const installed = component.pin.installed(dir);
      if (installed !== component.pin.version) {
        throw new Error(
          `${component.name} is ${installed}, but the texts in licenses/${component.id}/ and its source pointers were taken for ${component.pin.version}. Refresh them from the new version's upstream tag and update the pin in electron-builder/third-party-licenses.ts.`,
        );
      }
    }
    for (const name of component.checkedIn ?? []) {
      copyLicenseFile(
        path.join(checkedInDir, component.id, name),
        path.join(target, name),
      );
    }
    for (const file of component.files) {
      const { from, to } =
        typeof file === "string" ? { from: file, to: file } : file;
      copyLicenseFile(path.join(dir, from), path.join(target, to));
    }

    return {
      folder: component.id,
      license: component.license(platformName),
      name: component.name,
      source: component.source?.(platformName) ?? [],
      version: component.version(dir),
    };
  });

  writeFileSync(path.join(outDir, "README.txt"), renderLicenseIndex(entries));
  return entries;
}

function copyLicenseFile(from: string, to: string) {
  if (!existsSync(from)) {
    throw new Error(`License file not found at ${from}`);
  }
  cpSync(from, to, { recursive: true });
}
