import type { Plugin, ResolvedConfig, Rolldown } from "vite";

import { ValidateEnv } from "@julr/vite-plugin-validate-env";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import {
  defineConfig,
  MainConfigFactory,
  type MainViteConfig,
} from "electron-vite";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizePath, build as viteBuild } from "vite";

import { recordBundledPackages } from "./electron-builder/bundled-packages";
import { entriesApart } from "./electron-builder/entries-apart";
import { noHostOnlyModules } from "./electron-builder/host-only-modules";
import { licenseComments } from "./electron-builder/license-comments";
import { noElectronInWorkspace } from "./electron-builder/no-electron-in-workspace";
import { recordStartupBundle } from "./electron-builder/startup-bundle";
import {
  embeddedWasm,
  oneCopyOfViewerData,
} from "./electron-builder/viewer-data";
import { cacheTransforms, transformSalt } from "./scripts/dev-transform-cache";
import { projectIconFill } from "./scripts/project-icon-fill";
import { contentSecurityPolicyMeta } from "./src/content-security-policy";

// The app directory the main bundle imports and the icons electron-builder
// ships, assembled from the directory package's `services/` as this build
// sees it rather than as the last install left it. Run as its own process:
// electron-vite bundles this config beside it, and the script finds the
// folders from where it is.
execFileSync(
  process.execPath,
  [
    path.resolve(
      import.meta.dirname,
      "../../packages/directory/scripts/assemble-directory.ts",
    ),
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);

// electron-vite's dev watcher does two destructive things on a rebuild: a main
// rebuild hard-kills the Electron child and starts a new one, and a preload
// rebuild sends the renderer a full reload, which takes every task's `<webview>`
// and the agent-browser sessions attached to it. Neither waits for a graceful
// teardown, and in a checkout where several agents write at once, either can
// fire on an edit the instance being driven knows nothing about.
//
// Set on an instance that is being driven, so its main and preload stay at the
// bytes they booted with and only a deliberate restart changes them. The
// renderer keeps its dev server and its HMR either way: that is the half worth
// having, and it costs component state rather than the process.
const freezeNative = process.env.DISABLE_DEV_RELAUNCH === "true";
// Set as well on an instance whose page has to hold still for minutes, as the
// wireframe kit's snapshot capture: the renderer then gets no HMR or watcher,
// so another agent's edit can neither reload the page nor swap a component
// under it.
const freezeRenderer = process.env.DISABLE_DEV_HMR === "true";

// electron-vite passes `--remote-debugging-port` to the Electron child only
// when this is set, so without a default a hand-started dev instance has no
// debug endpoint and cannot be driven or handed to an agent. Defaulted here
// rather than in the `dev` script because `cross-env` assigns unconditionally,
// and callers that pick their own port (the Windows host runs both of its
// targets through `pnpm run dev`) have to keep it.
process.env.REMOTE_DEBUGGING_PORT ??= "48160";

const monorepoNamespace = "@instrument-org";
// Not including "components" it will be bundled by default in the client
const monorepoPackages = ["workspace", "shared", "ai-gateway"];

// What main loads from node_modules in a packaged app instead of carrying in
// its bundle: packages that find their own binaries, workers or WASM beside
// themselves at runtime, and `ws`, whose native speedups are optional
// requires. Everything else the monorepo packages use is bundled, since a
// launch otherwise spends most of main's startup resolving modules.
const mainKeepsExternal = [
  "@anthropic-ai/claude-agent-sdk",
  "@vscode/ripgrep",
  "agent-browser",
  "dugite",
  "just-bash",
  // Each loads its native addon by a path relative to its own files.
  "koffi",
  "transcribe-cpp",
  "velopack",
  "ws",
];

const mainExternalizeExclude = [
  // Monorepos packages export .ts files, which must be bundled
  ...monorepoPackages.map((pkg) => `${monorepoNamespace}/${pkg}`),
  "execa", // Unsure why this is needed, maybe ESM vs CJS?
];

const resolve = {
  alias: {
    "@": path.join(path.dirname(fileURLToPath(import.meta.url)), "src"),
  },
};

/**
 * This build of main and the workspace's host process, stamped into both:
 * the host refuses a main of another build (`bundledBuild`), as an update
 * that replaced the app's files under the running app leaves it.
 */
const instrumentBuild = `${(createRequire(import.meta.url)("./package.json") as { version: string }).version}+${Date.now().toString(36)}`;

// A preview build's name, inlined everywhere the shared constants are bundled:
// the renderer has no `process` to read it from, and the packaged app has no
// build environment.
const previewDefine = {
  "process.env.INSTRUMENT_PREVIEW_NAME": JSON.stringify(
    process.env.INSTRUMENT_PREVIEW_NAME ?? "",
  ),
};

// V8 keeps a source file at one byte a character only while every character is
// below U+0100: a single curly quote doubles what the whole file takes in
// memory, in every process that loads it. This writes the ones in code as
// escapes. Comments and tagged templates it leaves as they are, so JSDoc is
// dropped but for license comments (`licenseComments`), a template spells its
// own out, and `check-startup-bundle.ts` fails on what is left.
const oneByteOutput = {
  charset: "ascii",
  comments: { annotation: true, jsdoc: false, legal: true },
} satisfies Rolldown.OutputOptions;

// What main and the renderer ship: compressed, with every name kept, so a stack
// or a profile from someone's computer reads without its source map.
const builtOutput = {
  ...oneByteOutput,
  minify: {
    codegen: { removeWhitespace: true },
    compress: { keepNames: { class: true, function: true } },
    mangle: false,
  },
} satisfies Rolldown.OutputOptions;

let stagingCounter = 0;

/**
 * The preload every browser guest gets, built beside main: sandboxed, so one
 * CommonJS file with nothing but `electron` left to require, read from
 * `out/browser-guest`. Registered on the main build, which every dev and
 * build invocation runs.
 */
function buildBrowserGuest({
  minify,
  record,
}: {
  minify: boolean;
  record: boolean;
}): Plugin {
  const root = path.dirname(fileURLToPath(import.meta.url));
  const guestDir = path.join(root, "src/browser-guest");
  const common = {
    configFile: false as const,
    define: {
      "process.env.NODE_ENV": JSON.stringify(
        minify ? "production" : "development",
      ),
    },
    logLevel: "warn" as const,
    resolve,
    root,
  };
  return {
    async buildStart() {
      await viteBuild({
        ...common,
        build: {
          emptyOutDir: false,
          lib: {
            entry: path.join(guestDir, "preload.ts"),
            fileName: () => "preload.cjs",
            formats: ["cjs"],
          },
          minify,
          outDir: path.join(root, "out/browser-guest"),
          rollupOptions: { external: ["electron"] },
        },
        plugins: record ? [recordBundledPackages("browser-guest-preload")] : [],
      });
    },
    name: "browser-guest",
  };
}

/**
 * The programs of the workspace package the app starts beside main, built by
 * `config` into `out/workspace` in a build of their own, so a bundle main loads
 * has only what main uses. Registered on the main build, which every dev and
 * build invocation runs. In dev an edit to a file of theirs rebuilds main too,
 * which is what relaunches the app; an edit to any other leaves them as built.
 */
function buildWorkspacePrograms(config: MainViteConfig): Plugin {
  let main: ResolvedConfig;
  /** The files the programs are built from. */
  const sources = new Set<string>();
  let isBuilt = false;
  const build = async () => {
    const { outDir, sourcemap } = main.build;
    const factory = new MainConfigFactory(
      config,
      {
        build: { outDir: path.join(outDir, "../workspace"), sourcemap },
        configFile: false,
        logLevel: "warn",
        mode: main.mode,
        plugins: [
          {
            enforce: "pre",
            // As each loads, so a file that fails to parse is among them.
            load(id) {
              if (!id.startsWith("\0")) {
                sources.add(normalizePath(id.replace(/\?.*$/, "")));
              }
            },
            name: "workspace-programs-sources",
          },
        ],
      },
      { root: main.root },
    );
    await viteBuild(await factory.build());
    isBuilt = true;
  };
  return {
    async buildStart() {
      try {
        if (!isBuilt) {
          await build();
        }
      } finally {
        for (const file of sources) {
          this.addWatchFile(file);
        }
      }
    },
    configResolved(resolved) {
      main = resolved;
    },
    name: "workspace-programs",
    watchChange(file) {
      if (sources.has(normalizePath(file))) {
        isBuilt = false;
      }
    },
  };
}

// `buildStart` fires on every watch rebuild, so re-copying ~11MB of WASM each
// time is skipped when the destination already holds the current bytes. The
// mtime has to match exactly rather than merely be newer: pnpm hard links from
// its store, which carries the store's timestamps, so a reinstall can drop in a
// same-size asset that is older than what was copied before. Both sides are
// truncated to whole milliseconds because the stamp below goes through a `Date`,
// which drops the sub-millisecond precision a source file can carry.
async function copyVendorAsset({ from, to }: { from: string; to: string }) {
  const source = await fs.stat(from);
  try {
    const target = await fs.stat(to);
    if (
      target.size === source.size &&
      Math.trunc(target.mtimeMs) === Math.trunc(source.mtimeMs)
    ) {
      return;
    }
  } catch {
    // No destination yet.
  }
  await fs.mkdir(path.dirname(to), { recursive: true });
  // Stage then rename so an interrupted or concurrent build cannot leave a torn
  // binary in place, and stamp the source mtime so the skip check above holds.
  // The staging name is unique per writer: two builds sharing one checkout
  // would otherwise interleave into the same temp path, and the rename would
  // publish the mixed bytes with a current-looking mtime.
  const staging = `${to}.${process.pid}.${stagingCounter++}.tmp`;
  await fs.copyFile(from, staging);
  await fs.utimes(staging, source.atime, source.mtime);
  await fs.rename(staging, to);
}

const resourcesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "resources",
);

// The document viewers' engines, served over the app protocol's vendor host
// from `resources/vendor/` (`client/lib/document-viewers.ts`), by source.
function viewerWasm() {
  const require = createRequire(import.meta.url);
  const vendorDir = path.join(resourcesDir, "vendor");
  return [
    {
      from: require.resolve("@embedpdf/engine-runtime-wasm32/embedpdf.wasm"),
      to: path.join(vendorDir, "embedpdf.wasm"),
    },
    // The workspace's, not a viewer's: see `pdfiumWasmPath` below.
    {
      from: require.resolve("@embedpdf/pdfium/pdfium.wasm"),
      to: path.join(vendorDir, "pdfium.wasm"),
    },
    // The workspace's too: see `speechWasmPath` below.
    {
      from: require.resolve("phonon-tts/wasm/phonon_tts_bg.wasm"),
      to: path.join(vendorDir, "speech.wasm"),
    },
    {
      from: require.resolve("@extend-ai/react-docx/docx_wasm_bg.wasm"),
      to: path.join(vendorDir, "docx.wasm"),
    },
    {
      from: require.resolve("@extend-ai/react-pptx/pptx_wasm_bg.wasm"),
      to: path.join(vendorDir, "pptx.wasm"),
    },
    {
      from: require.resolve("@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm"),
      to: path.join(vendorDir, "xlsx.wasm"),
    },
    {
      from: require.resolve("@sqlite.org/sqlite-wasm/sqlite3.wasm"),
      to: path.join(vendorDir, "sqlite3.wasm"),
    },
  ];
}

// Registered on the main build alone. Every `electron-vite dev` and `build`
// invocation builds main, and the destinations are read by the main process, so
// a second registration would only add copies racing each other.
function copyVendorAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const assets = [
    {
      from: require.resolve("@tailwindcss/browser"),
      to: path.join(resourcesDir, "tailwind-browser.js"),
    },
    ...viewerWasm(),
  ];
  return {
    async buildStart() {
      for (const { from, to } of assets) {
        await copyVendorAsset({ from, to });
      }
    },
    name: "copy-vendor-assets",
  };
}

/**
 * Drops the renderer's own copies of the viewer engines. Each library falls
 * back to `new URL("…wasm", import.meta.url)`, so the build emits its wasm
 * into the renderer's assets, but every viewer is handed the vendor host's
 * copy before it parses (`client/lib/document-viewers.ts`), workers included,
 * so the emitted ones are never fetched. The Excel library's chart engines it
 * also embeds, and reads from there (`embeddedWasm`). Only an asset
 * byte-identical to a vendored or embedded engine goes. Registered on the
 * renderer and its workers, since either can emit one.
 */
function dropViewerWasmCopies(): Plugin {
  let engines: Buffer[] | undefined;
  return {
    apply: "build",
    enforce: "post",
    async generateBundle(_options, bundle) {
      engines ??= [
        ...(await Promise.all(
          viewerWasm().map(({ from }) => fs.readFile(from)),
        )),
        ...(await embeddedWasm()),
      ];
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "asset" || !fileName.endsWith(".wasm")) {
          continue;
        }
        const source = Buffer.from(output.source);
        if (engines.some((engine) => engine.equals(source))) {
          delete bundle[fileName];
        }
      }
    },
    name: "drop-viewer-wasm-copies",
  };
}

/**
 * Drops each font's older formats where the build has it as WOFF2 too. The
 * packages' stylesheets list WOFF2 first and Chromium takes the first format
 * it reads, so the others, kept for old browsers, are never fetched.
 */
function dropOldFontFormats(): Plugin {
  const nameOf = (asset: Rolldown.OutputAsset) => asset.names[0] ?? "";
  return {
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const assets = Object.values(bundle).filter(
        (output) => output.type === "asset",
      );
      const woff2 = new Set(
        assets.map(nameOf).filter((name) => name.endsWith(".woff2")),
      );
      for (const asset of assets) {
        const name = nameOf(asset);
        if (
          /\.(?:woff|ttf)$/.test(name) &&
          woff2.has(name.replace(/\.\w+$/, ".woff2"))
        ) {
          delete bundle[asset.fileName];
        }
      }
    },
    name: "drop-old-font-formats",
  };
}

const EXCALIDRAW_ASSETS = "excalidraw-assets";
// The CJK hand-drawn face is 12 MB of the 13; without it, Chinese and
// Japanese text in a drawing falls back to a system font.
const EXCALIDRAW_SKIPPED_FONTS = new Set(["Xiaolai"]);

/**
 * Excalidraw's fonts, served from the renderer's own origin under
 * `/excalidraw-assets/fonts/`, where `window.EXCALIDRAW_ASSET_PATH` points
 * (`client/components/file-viewer.tsx`): the dev server answers from the
 * package, and a build emits them beside the bundle. Its default is a CDN,
 * which `font-src 'self'` refuses.
 */
function excalidrawFonts(): Plugin {
  const require = createRequire(import.meta.url);
  const fontsDir = path.join(
    path.dirname(require.resolve("@excalidraw/excalidraw")),
    "fonts",
  );
  const fontFiles = async () => {
    const files: string[] = [];
    for (const family of await fs.readdir(fontsDir)) {
      if (EXCALIDRAW_SKIPPED_FONTS.has(family)) {
        continue;
      }
      for (const name of await fs.readdir(path.join(fontsDir, family))) {
        if (name.endsWith(".woff2")) {
          files.push(`${family}/${name}`);
        }
      }
    }
    return files;
  };
  return {
    configureServer(server) {
      const prefix = `/${EXCALIDRAW_ASSETS}/fonts/`;
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split("?")[0] ?? "";
        const relative = url.startsWith(prefix) ? url.slice(prefix.length) : "";
        if (!/^\w+\/[\w.-]+\.woff2$/.test(relative)) {
          next();
          return;
        }
        fs.readFile(path.join(fontsDir, relative)).then(
          (bytes) => {
            response.setHeader("Content-Type", "font/woff2");
            response.end(bytes);
          },
          () => {
            response.statusCode = 404;
            response.end();
          },
        );
      });
    },
    async generateBundle() {
      for (const file of await fontFiles()) {
        this.emitFile({
          fileName: `${EXCALIDRAW_ASSETS}/fonts/${file}`,
          source: await fs.readFile(path.join(fontsDir, file)),
          type: "asset",
        });
      }
    },
    name: "excalidraw-fonts",
  };
}

/**
 * Creates a plugin to validate production environment variables based on context.
 *
 * Electron Vite environment variable naming scheme:
 * - KEY=123                # not available
 * - MAIN_VITE_KEY=123      # only available in main process
 * - PRELOAD_VITE_KEY=123   # only available in preload scripts
 * - RENDERER_VITE_KEY=123  # only available in renderers
 * - VITE_KEY=123           # available in all processes
 */
function createValidateProductionEnv(
  context: "main" | "preload" | "renderer",
): Plugin {
  // Map of required environment variables by context
  const requiredVarsByContext = {
    main: [] as string[],
    preload: [] as string[],
    renderer: [] as string[],
  };

  return {
    configResolved(config) {
      if (config.mode !== "production") {
        return;
      }

      for (const key of requiredVarsByContext[context]) {
        if (!config.env[key]) {
          throw new Error(
            `Missing environment variable for ${context}: ${key}`,
          );
        }
      }
    },
    name: `validate-production-env:${context}`,
  };
}

// react-xlsx parses a workbook's XML in its worker only when `DOMParser`
// exists there, which it never does in a worker. This prepends the module that
// supplies one to the worker's entry, in dev (where the worker is served as a
// module) and in the build (where it is bundled through `worker.plugins`).
function xlsxWorkerDom(): Plugin {
  const shim = path.resolve(
    "src/client/components/document-viewers/xlsx-worker-dom.ts",
  );
  return {
    name: "xlsx-worker-dom",
    transform(code, id) {
      if (!/@extend-ai[/\\]react-xlsx[/\\]dist[/\\]xlsx-worker\.js$/.test(id)) {
        return null;
      }
      return { code: `import ${JSON.stringify(shim)};\n${code}`, map: null };
    },
  };
}

// just-bash starts its `sqlite3` WebAssembly runtime in a worker it finds
// beside its own module (`sqlite3-worker.js`), so it has to run from its own
// package folder. The build externalizes it with the
// rest of the monorepo's dependencies; dev bundles those into out/main, where
// the worker file does not exist and every run waits out the script timeout
// without a word. Dev externalizes it at its resolved path instead, since
// nothing under node_modules next to out/main can resolve the bare name.
function externalizeJustBashInDev(): Plugin {
  return {
    enforce: "pre",
    name: "externalize-just-bash-in-dev",
    async resolveId(source, importer, options) {
      if (source !== "just-bash") return null;
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      // As a file URL: Node's ESM loader takes a POSIX path as one, but reads
      // a Windows path's drive letter as a URL scheme and refuses to load it.
      return (
        resolved && {
          external: true,
          id: pathToFileURL(resolved.id).href,
        }
      );
    },
  };
}

export default defineConfig(({ command }) => {
  const require = createRequire(import.meta.url);
  // In dev, ffmpeg, 7-Zip, Darkline, gawk, jq, sed and sqlite3 run from the
  // copies `ffmpeg:download`, `7zip:download`, `darkline:download` and
  // `data-tools:download` vendor into resources/; a packaged build finds them
  // under its own resources path.
  const ffmpegDir =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/ffmpeg")
      : null;
  const sevenZipDir =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/7zip")
      : null;
  const darklineDir =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/darkline")
      : null;
  const dataToolsDir =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/data-tools")
      : null;
  const agentBrowserDir =
    command === "serve"
      ? path.dirname(require.resolve("agent-browser/package.json"))
      : null;
  // PDFium's WebAssembly, which `copyVendorAssets` puts in resources/vendor/
  // and the workspace's picture and PDF workers draw and read PDFs with.
  const pdfiumWasmPath =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/vendor/pdfium.wasm")
      : null;

  // The speech engine's WebAssembly, copied the same way, and the model and
  // voices `speech:download` vendors.
  const speechWasmPath =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/vendor/speech.wasm")
      : null;
  const speechDir =
    command === "serve"
      ? path.resolve(import.meta.dirname, "resources/speech")
      : null;

  const isProduction = command === "build";

  // What main and the workspace's programs share, all run by Electron's Node.
  const nodeBuild = {
    // Vite empties outDir on every rebuild, not just the first, and
    // electron-vite's watch hook only restarts the Electron child it
    // spawned itself. A second dev server (or a second Studio instance)
    // in this checkout therefore deletes out/main out from under a live
    // main process, and its next lazily-imported chunk -- most of
    // just-bash's ~170 builtins, plus our own dynamic imports -- dies
    // with ERR_MODULE_NOT_FOUND. Chunk names are content-hashed, so
    // leaving stale files behind is safe; only a build needs a clean dir.
    emptyOutDir: isProduction,
    externalizeDeps: {
      exclude: mainExternalizeExclude,
      include:
        // In dev, we must include all dependencies
        command === "serve" ? [] : mainKeepsExternal,
    },
    rollupOptions: {
      // node-liblzma and @mongodb-js/zstd are optional dependencies of just-bash that fail to build in CI.
      external: ["node-liblzma", "@mongodb-js/zstd"],
      // Rolldown's default region comments name each module by id, and a
      // `?nodeWorker` import's id carries its importer's absolute path,
      // which would ship the build machine's checkout path in the bundle.
      experimental: { attachDebugInfo: "none" },
      onwarn(warning, warn) {
        if (
          warning.code === "UNUSED_EXTERNAL_IMPORT" &&
          warning.message.includes("ZodFirstPartyTypeKind")
        ) {
          // Suppresses "ZodFirstPartyTypeKind" is imported from external module "zod" but never used
          // Due to OpenRouter AI SDK Provider using older Zod
          // Remove this if they update https://github.com/OpenRouterTeam/ai-sdk-provider
          return;
        }
        if (warning.code === "UNRESOLVED_IMPORT") {
          throw new Error(warning.message);
        }
        warn(warning);
      },
      output: isProduction ? builtOutput : oneByteOutput,
    },
    sourcemap: isProduction,
  } satisfies MainViteConfig["build"];
  const nodeDefine = {
    ...previewDefine,
    // TEST SEAM: a Windows build made with this set reads its Velopack
    // feed there (a folder or a URL) instead of the releases bucket's, so
    // the update and the move from NSIS can run against a local feed on a
    // test host. A release is built without it.
    "process.env.INSTRUMENT_VELOPACK_FEED_URL": JSON.stringify(
      process.env.INSTRUMENT_VELOPACK_FEED_URL ?? "",
    ),
    __AGENT_BROWSER_DIR__: JSON.stringify(agentBrowserDir),
    __DARKLINE_DIR__: JSON.stringify(darklineDir),
    __DATA_TOOLS_DIR__: JSON.stringify(dataToolsDir),
    __FFMPEG_DIR__: JSON.stringify(ffmpegDir),
    __INSTRUMENT_BUILD__: JSON.stringify(instrumentBuild),
    __PDFIUM_WASM_PATH__: JSON.stringify(pdfiumWasmPath),
    __SEVEN_ZIP_DIR__: JSON.stringify(sevenZipDir),
    __SPEECH_DIR__: JSON.stringify(speechDir),
    __SPEECH_WASM_PATH__: JSON.stringify(speechWasmPath),
  };

  // One build for all of them, since the shell is mostly the host's own code.
  const workspacePrograms = {
    build: {
      ...nodeBuild,
      lib: {
        entry: Object.fromEntries(
          [
            // The agent's shell, which the app forks as a utility process
            // (`bash-worker.ts`).
            "bash-worker",
            // Reads documents in a thread the agent's shell starts
            // (`main-services/start-values.ts` says where it is).
            "document-text-worker",
            // The Mac apps' MCP server, which the app runs as Node by its
            // own executable (`macAppsServerPath`), as its own file.
            "mac-apps-server",
            // The copier of the workspace's records, which the app runs as
            // Node by its own executable (`records-copier.ts`).
            "records-copier",
            // Makes speech in a thread that main starts for Listen, and the
            // agent's shell for `speak` (`main-services/start-values.ts`
            // says where it is).
            "speech-worker",
            // The workspace's host, which the app forks as a utility process
            // (`workspace-host.ts`).
            "workspace-host",
          ].map((name) => [
            name,
            require.resolve(`@instrument-org/workspace/${name}`),
          ]),
        ),
      },
    },
    define: nodeDefine,
    plugins: [
      ...(command === "serve" ? [externalizeJustBashInDev()] : []),
      licenseComments(),
      // Each entry above runs as it loads, so none may be loaded by another,
      // lazy chunks included.
      entriesApart(),
      ...(isProduction
        ? [
            recordBundledPackages("workspace"),
            // The workspace runs in a process with no Electron; a production
            // build bundles its dependencies, so the guard sees through them.
            noElectronInWorkspace(),
            recordStartupBundle("workspace", {
              roots: [/lib\/workspace-host\/host-main\.ts$/],
            }),
          ]
        : []),
    ],
  } satisfies MainViteConfig;

  return {
    main: {
      build: {
        ...nodeBuild,
        lib: {
          // `boot.ts` puts the first window up before it loads `index.ts`,
          // and is what `out/main/index.js` (package.json's `main`) runs.
          entry: {
            index: path.join(process.cwd(), "src/electron-main/boot.ts"),
            // The speech engine, which the app forks as a utility process
            // (`dictation/dictation-here.ts`).
            "dictation-engine": path.join(
              process.cwd(),
              "src/dictation-engine/engine.ts",
            ),
          },
        },
        watch: freezeNative ? null : {}, // Rebuild and relaunch on a source change
      },
      define: nodeDefine,
      plugins: [
        ...(command === "serve" ? [externalizeJustBashInDev()] : []),
        copyVendorAssets(),
        licenseComments(),
        buildBrowserGuest({ minify: isProduction, record: isProduction }),
        buildWorkspacePrograms(workspacePrograms),
        // The workers main starts are entries of its build too, which run as
        // they load.
        entriesApart(),
        noHostOnlyModules(),
        ...(isProduction
          ? [
              recordBundledPackages("main"),
              // `boot.ts` awaits `before-ready.ts` before `ready` and loads
              // `index.ts` once the first window is up, so all three are
              // startup, and the first two are what comes before the window.
              recordStartupBundle("main", {
                parts: {
                  "before-window": [
                    /electron-main\/boot\.ts$/,
                    /electron-main\/before-ready\.ts$/,
                  ],
                },
                roots: [
                  /electron-main\/boot\.ts$/,
                  /electron-main\/before-ready\.ts$/,
                  /electron-main\/index\.ts$/,
                ],
              }),
            ]
          : []),
        createValidateProductionEnv("main"),
        ValidateEnv({ configFile: "./validate-env" }),
      ],
      resolve,
    },
    preload: {
      build: {
        // Same rebuild-wipe hazard as main: a window or webview created while
        // out/preload is empty gets no preload script at all.
        emptyOutDir: isProduction,
        lib: {
          entry: path.join(process.cwd(), "src/electron-preload/index.ts"),
        },
        sourcemap: isProduction,
        watch: freezeNative ? null : {}, // Rebuild and full-reload the renderer on a source change
      },
      plugins: [
        createValidateProductionEnv("preload"),
        ...(isProduction
          ? [recordBundledPackages("preload"), recordStartupBundle("preload")]
          : []),
      ],
      define: previewDefine,
      resolve,
    },
    renderer: {
      define: previewDefine,
      build: {
        rollupOptions: {
          input: {
            browser: path.join(process.cwd(), "src/index.html"),
          },
          output: {
            ...(isProduction ? builtOutput : oneByteOutput),
            // What the window loads before it can draw, as one file. Left to
            // itself, the build cuts the startup graph into a few hundred
            // chunks by which lazy screens share them, and every one is a
            // request main answers before the first paint.
            codeSplitting: {
              groups: [{ name: "startup", tags: ["$initial"] }],
            },
          },
        },
        sourcemap: isProduction,
        watch: {}, // Enable hot reloading
      },
      // Each document viewer spawns its parser worker with `new Worker(new
      // URL("./x.js", import.meta.url), { type: "module" })`. Pre-bundling
      // rewrites `import.meta.url` to the dependency cache, where the sibling
      // worker file does not exist, so the dev server answers with the SPA
      // fallback HTML and the worker dies on load. Serving these unbundled
      // lets Vite's worker transform resolve the real entry.
      optimizeDeps: {
        exclude: [
          "@extend-ai/react-docx",
          "@extend-ai/react-pptx",
          "@extend-ai/react-xlsx",
        ],
        // Excluding a package stops its CommonJS-only imports from being
        // converted to ESM, so those are pre-bundled on their own.
        include: [
          "@extend-ai/react-docx > utif",
          "@xmldom/xmldom",
          "react-dom/server",
          // The scan of the source misses these icons, so the first window
          // to draw one finds it late and reloads, which a run with the
          // renderer frozen (DISABLE_DEV_HMR) cannot take.
          "@phosphor-icons/react/Link",
          "@phosphor-icons/react/Plug",
        ],
        rolldownOptions: {
          // Dependencies like TanStack Router open their files with "use
          // client", which only means something to React Server Components.
          // The optimizer only bundles dependencies, so dropping it is safe.
          onwarn(warning, warn) {
            if (warning.code === "MODULE_LEVEL_DIRECTIVE") {
              return;
            }
            warn(warning);
          },
        },
      },
      plugins: [
        createValidateProductionEnv("renderer"),
        contentSecurityPolicyMeta({
          previewName: process.env.INSTRUMENT_PREVIEW_NAME,
        }),
        tanstackRouter({
          autoCodeSplitting: true,
          // Paths are relative to the renderer `root` (`src`) below, not cwd:
          // router-plugin >=1.168 resolves these against Vite's config.root.
          generatedRouteTree: "./client/routeTree.gen.ts",
          routesDirectory: "./client/routes",
        }),
        projectIconFill(),
        react(),
        command === "serve"
          ? cacheTransforms(babel({ presets: [reactCompilerPreset()] }), {
              root: path.resolve(import.meta.dirname, "../.."),
              // Read from disk: the config runs from a bundled copy beside it.
              salt: transformSalt(import.meta.dirname, {
                files: [
                  path.join(import.meta.dirname, "electron.vite.config.ts"),
                  path.join(import.meta.dirname, "../../pnpm-lock.yaml"),
                ],
                packages: [
                  "@babel/core",
                  "@rolldown/plugin-babel",
                  "@vitejs/plugin-react",
                  "babel-plugin-react-compiler",
                ],
              }),
            })
          : babel({ presets: [reactCompilerPreset()] }),
        tailwindcss(),
        xlsxWorkerDom(),
        oneCopyOfViewerData(),
        dropViewerWasmCopies(),
        dropOldFontFormats(),
        licenseComments(),
        excalidrawFonts(),
        ...(isProduction
          ? [
              recordBundledPackages("renderer"),
              // The page, and the window's own route, whose component the
              // router splits into a chunk it loads before the first paint.
              recordStartupBundle("renderer", {
                roots: [
                  /\/src\/index\.html$/,
                  /\/routes\/_app\/route\.tsx\?tsr-split=component$/,
                ],
              }),
            ]
          : []),
      ],
      resolve,
      root: path.resolve("src"),
      // Just the entry, deliberately. The dev server transforms on one thread,
      // and its head start on the renderer is shorter than a wide warmup list
      // takes to drain -- so warming the route modules as well pushes the
      // request for index.html itself behind the queue, and the window paints
      // about a second later than with no warmup at all. Warming the entry
      // alone stays inside the head start and is ahead on every measure.
      server: {
        // The same policy the app scheme sends with the built renderer's
        // pages (`RENDERER_DOCUMENT_POLICY`), so a frozen dev window reports
        // what its JavaScript was running and the window can profile itself.
        headers: {
          "Document-Policy":
            "include-js-call-stacks-in-crash-reports, js-profiling",
        },
        warmup: {
          clientFiles: ["./client/main.tsx"],
        },
        ...(freezeRenderer ? { hmr: false, watch: null } : {}),
      },
      // The document viewers' parser workers are module workers whose entries
      // code-split, which the default IIFE worker format cannot express, so the
      // build fails without this.
      worker: {
        format: "es",
        plugins: () => [
          xlsxWorkerDom(),
          oneCopyOfViewerData(),
          dropViewerWasmCopies(),
          licenseComments(),
        ],
        rollupOptions: { output: isProduction ? builtOutput : oneByteOutput },
      },
    },
  };
});
