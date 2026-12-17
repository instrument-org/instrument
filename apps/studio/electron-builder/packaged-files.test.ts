import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const studioDir = path.resolve(import.meta.dirname, "..");

// electron-builder's own config loader and file matchers, which it does not
// export. Its rules for merging `files` with a platform's own are what this
// tests, so a copy of them would prove nothing.
const builderRequire = createRequire(
  realpathSync(
    path.join(studioDir, "node_modules/electron-builder/package.json"),
  ),
);
const libDir = path.dirname(
  builderRequire.resolve("app-builder-lib/package.json"),
);

type Platform = "linux" | "mac" | "win";
type FileFilter = (
  file: string,
  stat: { isDirectory: () => boolean; isFile: () => boolean },
) => boolean;

// The two internals are untyped JavaScript, so their shapes are stated here.
const { getConfig } = builderRequire(
  path.join(libDir, "out/util/config/config.js"),
) as {
  getConfig: (
    projectDir: string,
    configPath: string,
    overrides: null,
  ) => Promise<Record<Platform, object>>;
};
const { getMainFileMatchers } = builderRequire(
  path.join(libDir, "out/fileMatcher.js"),
) as {
  getMainFileMatchers: (
    appDir: string,
    destination: string,
    macroExpander: (pattern: string) => string,
    platformOptions: object,
    platformPackager: object,
    outDir: string,
    isElectronCompile: boolean,
  ) => { createFilter: () => FileFilter }[];
};

const isFile = { isDirectory: () => false, isFile: () => true };

describe("the files electron-builder packs", () => {
  it.each<Platform>(["mac", "linux", "win"])(
    "leaves sources, build output and source maps out on %s",
    async (platform) => {
      const config = await getConfig(studioDir, "electron-builder.ts", null);
      const filters = getMainFileMatchers(
        studioDir,
        path.join(studioDir, "packed"),
        (pattern) => pattern,
        config[platform],
        {
          info: {
            buildResourcesDir: "build",
            config,
            debugLogger: { isEnabled: false },
            isPrepackedAppAsar: false,
            projectDir: studioDir,
          },
        },
        path.join(studioDir, "dist"),
        false,
      ).map((matcher) => matcher.createFilter());

      // Each matcher copies on its own, so a file ships when any one takes it.
      const packed = [
        "AGENTS.md",
        "native/mac-helper/.build/apple/module.pcm",
        "out/main/index.js",
        "out/main/index.js.map",
        "package.json",
        "resources/ffmpeg/bin/ffmpeg",
        "scripts/tag-release.ts",
        "src/client/main.tsx",
      ].filter((file) =>
        filters.some((filter) => filter(path.join(studioDir, file), isFile)),
      );

      expect(packed).toEqual([
        "out/main/index.js",
        "package.json",
        "resources/ffmpeg/bin/ffmpeg",
      ]);
    },
  );
});
