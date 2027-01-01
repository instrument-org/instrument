// Keeps a Vite plugin's transforms on disk between runs of the dev server and
// of the tests. The React Compiler's Babel pass is most of what a dev boot
// spends, and a test that renders the window: every client module goes
// through it again on every start, on Vite's one thread, while the window
// waits. A module whose text, path and plugin versions are unchanged gets its
// last output back instead.
//
// The cache is shared by every checkout on the machine, so a new worktree's
// first run finds what another checkout compiled. Paths are kept relative
// to the checkout, in the key and in the source map, which is all that
// differs between two checkouts' outputs for the same file.

import type { Rolldown } from "vite";

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";

/** Entries nobody used in this long are deleted when a dev server starts. */
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;

/** In the user's own cache folder, which no other account can write. */
const CACHE_DIR = path.join(
  homedir(),
  process.platform === "darwin"
    ? "Library/Caches"
    : process.platform === "win32"
      ? "AppData/Local"
      : ".cache",
  "instrument-dev-transforms",
);

const ROOT_MARK = "<checkout>";

type Transformed = { code?: string; map?: unknown };

type Handler = (
  this: unknown,
  code: string,
  id: string,
  options?: unknown,
) => Promise<Transformed | null | undefined> | Transformed | null | undefined;

/**
 * What decides a transform's output besides the module: `packages` and all
 * they depend on, as installed for the directory `from`, the patches the
 * lockfile names for any of them, and the text of `files` (the module that
 * sets the plugin's options). The rest of the lockfile is left out: it changes
 * several times a day, and each change would compile every module again.
 */
export function transformSalt(
  from: string,
  {
    files,
    lockfile,
    packages,
  }: { files: string[]; lockfile: string; packages: string[] },
) {
  const installed = new Map<string, { name: string; version: string }>();
  const add = (name: string, dependent: string) => {
    const folder = (
      createRequire(`${dependent}${path.sep}`).resolve.paths(name) ?? []
    )
      .map((modules) => path.join(modules, name))
      .find((candidate) => existsSync(path.join(candidate, "package.json")));
    if (!folder) {
      throw new Error(`${name} is not installed for ${dependent}`);
    }
    const real = realpathSync(folder);
    if (installed.has(real)) {
      return;
    }
    const manifest = JSON.parse(
      readFileSync(path.join(real, "package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      name: string;
      version: string;
    }; // A package manifest.
    installed.set(real, manifest);
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      add(dependency, real);
    }
  };
  for (const name of packages) {
    add(name, from);
  }
  const names = new Set([...installed.values()].map(({ name }) => name));
  const versions = [...installed.values()].map(
    ({ name, version }) => `${name}@${version}`,
  );
  const patches =
    /^patchedDependencies:\r?\n((?: .*\r?\n)+)/m
      .exec(readFileSync(lockfile, "utf8"))?.[1]
      ?.split(/\r?\n/)
      .filter((line) => names.has(/^ +'?(.[^@:']*)/.exec(line)?.[1] ?? "")) ??
    [];
  const hash = createHash("sha256");
  for (const part of [
    ...[...new Set(versions)].sort(),
    ...patches,
    ...files.map((file) => readFileSync(file)),
  ]) {
    hash.update(part).update("\0");
  }
  return hash.digest("hex");
}

/**
 * `plugin` with its transform's output cached on disk under a key made of
 * `salt` ({@link transformSalt}), the module's path within `root`, its
 * module type and its text.
 */
export async function cacheTransforms(
  pending: Promise<Rolldown.Plugin>,
  { root, salt }: { root: string; salt: string },
): Promise<Rolldown.Plugin> {
  const plugin = await pending;
  const hook = plugin.transform;
  if (!hook || typeof hook === "function") {
    throw new Error(`${plugin.name} has no transform with a filter to cache`);
  }
  // The plugin sets its filter on this same object later, so only the
  // handler is replaced.
  const transform = hook.handler as Handler; // The hook's type, narrowed to the arguments read here.
  pruneOldEntries();
  // Module ids use forward slashes on every system.
  const rootId = root.replaceAll("\\", "/");
  const prefix = `${rootId}/`;
  hook.handler = async function cachedTransform(
    this: { environment?: { name: string } },
    code: string,
    id: string,
    options?: unknown,
  ) {
    if (!id.startsWith(prefix)) {
      return transform.call(this, code, id, options);
    }
    const key = createHash("sha256")
      .update(salt)
      .update("\0")
      // The React Compiler adds its Fast Refresh code only in development.
      .update(process.env.NODE_ENV ?? "")
      .update("\0")
      .update(this.environment?.name ?? "")
      .update("\0")
      .update(id.slice(prefix.length))
      .update("\0")
      .update(
        String((options as { moduleType?: string } | undefined)?.moduleType),
      )
      .update("\0")
      .update(code)
      .digest("hex");
    const file = path.join(CACHE_DIR, key.slice(0, 2), `${key}.json`);
    try {
      const cached = fromCache(await fs.readFile(file, "utf8"), rootId);
      // Marks it used, for pruning.
      const now = new Date();
      fs.utimes(file, now, now).catch(() => undefined);
      return cached;
    } catch {
      // Not compiled before, or written by an interrupted run.
    }
    const result = await transform.call(this, code, id, options);
    if (result) {
      void write(file, toCache(result, rootId));
    }
    return result;
  } as typeof hook.handler;
  return plugin;
}

function toCache(result: Transformed, root: string) {
  return JSON.stringify(result).replaceAll(
    JSON.stringify(root).slice(1, -1),
    ROOT_MARK,
  );
}

function fromCache(text: string, root: string): Transformed {
  return JSON.parse(
    text.replaceAll(ROOT_MARK, JSON.stringify(root).slice(1, -1)),
  ) as Transformed; // Written by toCache from a transform's result.
}

/** Written whole or not at all, since another checkout may read it at once. */
async function write(file: string, text: string) {
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const staging = `${file}.${process.pid}.tmp`;
    await fs.writeFile(staging, text);
    await fs.rename(staging, file);
  } catch {
    // A transform that is not cached is only compiled again next time.
  }
}

/** Deletes entries no run has used for {@link KEEP_MS}, once per start. */
function pruneOldEntries() {
  const now = Date.now();
  setTimeout(() => {
    try {
      mkdirSync(CACHE_DIR, { recursive: true });
      for (const bucket of readdirSync(CACHE_DIR)) {
        const dir = path.join(CACHE_DIR, bucket);
        for (const name of readdirSync(dir)) {
          const file = path.join(dir, name);
          if (now - statSync(file).mtimeMs > KEEP_MS) {
            void fs.rm(file, { force: true });
          }
        }
      }
    } catch {
      // Pruning is housekeeping; the next start tries again.
    }
  }, 60_000).unref();
}
