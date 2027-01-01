import type { KnipConfig } from "knip";

// A `!` suffix marks a pattern as production, i.e. kept under `knip --production`
// (knip.production.config.ts), which drops test files and everything they
// reach. Every non-test entry carries it so that run reports the code whose only
// consumers are tests. `"!<pattern>!"` is the inverse: negated in production only,
// which is how test support files stay out of that run without being ignored in
// the default one.
//
// knip's default project glob (its extension list plus the css the postcss plugin
// adds), restated so a workspace can pair it with a production-only negation.
const projectFiles = "**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts,css}!";

const config = {
  // The 2.0 wireframe kit's .js files are page scripts build.mjs reads as text, not modules.
  ignore: [
    "registry/**/*",
    ".agents/skills/**/*",
    ".agents/wireframe-kit/**/*.js",
  ],
  // electron-chrome-extensions and its web store stay as upstream wrote them,
  // exports it never uses included, so its releases apply to them.
  ignoreIssues: {
    "packages/electron-chrome-*/src/**": ["exports", "types", "enumMembers"],
    // Vitest loads each in place of the package it is named after, so the
    // package's importers read these exports.
    "packages/workspace/__mocks__/*": ["exports", "types"],
  },
  // Namespace members are exported for organization (see AGENTS.md), not always
  // consumed cross-file. knip 5 did not check them; keep that scope under knip 6.
  rules: {
    namespaceMembers: "off",
  },
  workspaces: {
    ".": {
      entry: [
        "knip.production.config.ts!",
        "scripts/*.ts!",
        // A fixture too big to write by hand is written by its own script.
        "fixtures/workspaces/*/generate.ts!",
        ".agents/wireframe-kit/**/*.{ts,mjs}!",
      ],
      ignoreBinaries: ["actionlint", "electron"],
      ignoreDependencies: [
        "@instrument-org/agent-hooks", // Used in .codex/hooks.json and .claude/settings.json hook commands
        "tailwindcss", // Runtime dependency of oxlint-tailwindcss
      ],
    },
    "apps/studio": {
      entry: [
        "scripts/*.{ts,tsx,js}!",
        // Loaded as an extension and run as its native host by scripts/check-extension-runtime.ts.
        "scripts/extension-runtime-fixture/*.{js,mjs}!",
        "electron-builder/win-cloud-hsm-sign.js!",
        "electron-builder/win-sign-file.js!",
        "src/client/components/ui/*.tsx!",
        "src/client/router.tsx!",
        "src/client/main.tsx!",
        "src/electron-main/boot.ts!",
        // The speech engine, forked by its built path (dictation-here.ts).
        "src/dictation-engine/engine.ts!",
        "src/electron-preload/index.ts!",
        // Browser guest preload: built by a nested Vite build in electron.vite.config.ts.
        "src/browser-guest/preload.ts!",
        "src/index.html!",
        // Copied into Getting started's project for its agent to run, with the agent shell's `instrument` global.
        "src/electron-main/getting-started/pages/**/*.mjs!",
        "electron-builder.ts!",
        // Built by name into the spreadsheet worker by electron.vite.config.ts.
        "src/client/components/document-viewers/xlsx-worker-dom.ts!",
        "validate-env.ts!",
      ],
      ignoreBinaries: [
        "magick", // System ImageMagick used to generate the Windows folder icon
        "yq", // On the Ubuntu runner image; parses update feeds in the publish job (scripts/merge-mac-feeds.ts, scripts/sign-linux-feeds.ts)
        "swift", // Xcode toolchain that builds the Mac helper (scripts/build-mac-helper.ts)
        "clang", // Xcode toolchain that links the Mac helper's native module
        "swiftc", // Xcode toolchain that builds the keychain check helper, one architecture at a time
        "lipo", // Joins the keychain check helper's architectures into one binary
        "strip", // Takes the symbols out of packaged programs: Xcode's on macOS, binutils' on Linux (electron-builder/strip-symbols.ts)
        "plutil", // macOS tool that names the dev Electron clone (scripts/dev-supervisor.ts)
        "pgrep", // Finds WindowServer and a dev run's processes (scripts/window-server.ts, scripts/dev-supervisor.ts)
        "op",
        "xdg-open",
        "mkfifo", // Holds a read open in a test (src/electron-main/bookmarks/serve-bookmarks.test.ts)
      ],
      ignoreDependencies: [
        "node-api-headers", // Resolved by path in scripts/build-mac-helper.ts
        "dugite", // Needed to ensure the git binary is available
        "just-bash", // Kept external by electron.vite.config.ts and loaded by the bundled workspace package, so it ships as a dependency
        "@anthropic-ai/claude-agent-sdk", // Resolved at runtime by ai-gateway's createRequire for the Claude Code manifest
        "undici", // Imported by the bundled workspace package's system proxy, which the build keeps external, so it ships as a dependency
      ],
      paths: {
        "@/*": ["src/*"],
      },
      postcss: true, // Not getting picked up by the plugin
      project: [
        projectFiles,
        "!src/tests/**!",
        // What the sequence tests play, and the product guide's reference and
        // what the agent is told of each screen, which tests write and check.
        "!src/client/components/window/{tab,window}-sequences.ts!",
        "!src/client/lib/product-guide{,-files}.ts!",
        "!src/client/components/settings/{agent-answers,settings-for-chats}.ts!",
        "!src/client/components/window/agent-answers.ts!",
        // The build's own: the production run leaves out electron.vite.config.ts,
        // which uses them.
        "!electron-builder/**!",
        "!src/content-security-policy.ts!",
        "!vitest.smoke.config.ts!",
      ],
    },
    "packages/ai-gateway": {
      project: [projectFiles, "!src/test/**!"],
    },
    "packages/electron-chrome-extensions": {
      ignoreBinaries: [
        "reg", // Windows' registry tool, which finds a native messaging host's manifest (src/browser/api/lib/winreg.ts)
      ],
    },
    "packages/directory": {
      entry: ["scripts/*.ts!"],
    },
    "packages/typescript-config": {},
    "packages/workspace": {
      // Its entries are what Studio may import, so an export nothing imports
      // is reported there too.
      includeEntryExports: true,
      // The eval and script trees are reached through package.json scripts, which
      // knip drops in production mode; name them so only tests get dropped there.
      // The default run calls `evals/cli.ts!` redundant for that reason: keep it.
      // The hand-off matrix runs on its own, and preloads the three evals/lib
      // modules into each child it starts with `--import`.
      entry: [
        "__mocks__/*",
        // vitest.config.ts lists it only when INSTRUMENT_BASH_WORKER=1.
        "src/test/setup-bash-worker.ts",
        "evals/cli.ts!",
        "evals/handoff-matrix.ts!",
        "evals/user-view-grade.ts!",
        "evals/lib/memoize-model-catalogs.ts!",
        "evals/lib/pin-openrouter-model.ts!",
        "evals/lib/retry-workers-ai-rate-limits.ts!",
        "scripts/*.ts!",
        // Started by path as the Mac apps' stand-in server, by the tests and the evals.
        "src/test/helpers/mac-apps-stand-in.ts",
        // Built by name for the host crash test (`apps/studio/src/tests/host-process.ts`).
        "src/test/helpers/shell-child-process.ts",
        // Run by path through `studio-drive run`, by the same-behavior check's Studio mode.
        "evals/same-behavior/driver.ts",
      ],
      ignore: ["fixtures/**/*", "evals/fixtures/**/*"],
      ignoreBinaries: [
        "mkfifo", // Makes the FIFO a tier B uutils file must not be (unsandboxed-uutils-operand.test.ts)
        "chflags", // macOS tool that locks the file the locked-file eval case writes to (evals/cases/permissions.ts)
        "diff", // Shows how two runs of the same-behavior check differ (evals/same-behavior/compare.ts)
        "openssl", // Makes the certificate the evals' site stand-ins serve (evals/lib/site-stand-ins.ts)
        "uv", // Finds a managed Python for the instrument module's test (src/lib/capabilities/python-runtime.test.ts)
        "reg", // Windows' registry tool, which finds a LibreOffice the person installed (src/lib/office/install.ts)
      ],
      ignoreDependencies: [
        "@types/json-schema", // Types the ai package's JSONSchema7 re-export, never imported by name
      ],
      project: [projectFiles, "!src/test/**!"],
    },
  },
} satisfies KnipConfig;

export default config;
