// The React Compiler for the dev server and the tests, with each module it
// compiled kept on disk. In a module of its own, whose text is in the cache's
// key, so a change to the compiler's options compiles everything again and a
// change to the rest of a config does not.
import babel from "@rolldown/plugin-babel";
import { reactCompilerPreset } from "@vitejs/plugin-react";
import path from "node:path";

import { cacheTransforms, transformSalt } from "./dev-transform-cache.ts";

/** `studio` is apps/studio, named by the config since a config runs from a copy of itself. */
export function cachedReactCompiler(studio: string) {
  const root = path.resolve(studio, "../..");
  return cacheTransforms(babel({ presets: [reactCompilerPreset()] }), {
    root,
    salt: transformSalt(studio, {
      files: [path.join(studio, "scripts/react-compiler-plugin.ts")],
      lockfile: path.join(root, "pnpm-lock.yaml"),
      packages: [
        "@babel/core",
        "@rolldown/plugin-babel",
        "@vitejs/plugin-react",
        "babel-plugin-react-compiler",
      ],
    }),
  });
}
