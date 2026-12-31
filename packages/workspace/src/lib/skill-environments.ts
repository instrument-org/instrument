import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { getIgnore } from "./get-ignore";
import { canonicalizeThroughMissing, hostPathWithin } from "./host-path";
import { normalizePath } from "./normalize-path";
import { runPnpmCommand } from "./run-pnpm";
import { ensureManagedPython, runUvCommand } from "./run-uv";
import { runtimeLayout } from "./runtime-dir";
import { SKILL_COPY_IGNORE } from "./skill-artifact-ignore";
import { getSkillPackageFingerprint } from "./skill-package-fingerprint";
import { MANAGED_PYTHON_VERSION, nearestVenv, venvPython } from "./uv";
import { hasUsableVenv, type VenvError } from "./venv";
import { workspacePlaces } from "./workspace-places";
import { getWorkspaceSkillsDir } from "./workspace-skills-dir";

/**
 * Part of every environment's name, so one built a way this build no longer
 * builds is never taken for one it would.
 */
const ENVIRONMENT_FORMAT = 2;

/**
 * What the name of an environment built for a skill the app ships starts
 * with. One built for a skill any chat can change (the workspace's own) has
 * none, so it is never taken for a shipped skill's, whatever the two lock,
 * and neither is a folder named some other way.
 */
const SHIPPED_ENVIRONMENT_PREFIX = "shipped-";

/** The names {@link environmentDir} gives. */
const ENVIRONMENT_NAME = new RegExp(
  `^(?:${SHIPPED_ENVIRONMENT_PREFIX})?[0-9a-f]{16}$`,
);

/**
 * How long an environment no installed skill here uses stays after its last
 * use. The folder is shared: another workspace, or another version of the
 * app, may have the skill that does.
 */
const UNUSED_ENVIRONMENT_MS = 14 * 24 * 60 * 60 * 1000;

/** Long enough for a cold cache to fetch a skill's wheels on a slow connection. */
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;

/** What the managed Python a first Python environment waits for is allowed: a download on a slow connection. */
const PYTHON_INSTALL_ALLOWANCE_MS = 10 * 60 * 1000;

/**
 * The longest a skill's setup takes: its Node environment, then the managed
 * Python and its Python environment. Whoever waits on a setup waits this
 * long, so a build fails with its own reason rather than being given up on
 * while it still runs.
 */
export const SKILL_SETUP_LIMIT_MS =
  2 * BUILD_TIMEOUT_MS + PYTHON_INSTALL_ALLOWANCE_MS;

const PYTHON_PROJECT_FILE = "pyproject.toml";
const PYTHON_LOCKFILE = "uv.lock";
const NODE_PROJECT_FILE = "package.json";
const NODE_MODULES = "node_modules";

/** The site-packages folder the layer's `sitecustomize` adds. */
const EXTRA_SITE_PACKAGES = "INSTRUMENT_EXTRA_SITE_PACKAGES";
const SITE_LAYER_FILE = "sitecustomize.py";

/**
 * Lays a second environment's packages behind the ones Python runs with.
 * `site` imports `sitecustomize` once it has put the interpreter's own
 * site-packages on `sys.path`, so `site.addsitedir` appends the folder after
 * them and runs its `.pth` files, where `PYTHONPATH` would put it ahead of
 * them. It takes its own folder back off `sys.path`, then runs the
 * `sitecustomize` it stands in front of, where the interpreter or a package
 * has one (a Python on this computer may, though none the app builds does).
 * A Python of another version, which a program the script starts may run,
 * adds nothing, and a folder already on the path is not added again.
 */
const SITE_LAYER_SOURCE = `import importlib.machinery
import importlib.util
import os
import site
import sys


def _layer():
    def key(entry):
        return os.path.normcase(os.path.realpath(entry))

    here = key(os.path.dirname(__file__))
    sys.path[:] = [entry for entry in sys.path if not entry or key(entry) != here]
    extra = os.environ.get("${EXTRA_SITE_PACKAGES}", "")
    if (
        "%d.%d" % sys.version_info[:2] == "${MANAGED_PYTHON_VERSION}"
        and os.path.isdir(extra)
        and key(extra) not in [key(entry) for entry in sys.path if entry]
    ):
        site.addsitedir(extra)
    spec = importlib.machinery.PathFinder.find_spec("sitecustomize", sys.path)
    if spec is not None and spec.loader is not None:
        module = importlib.util.module_from_spec(spec)
        sys.modules["sitecustomize"] = module
        spec.loader.exec_module(module)


_layer()
del _layer
`;

function environmentsDir(): AbsolutePath {
  return AbsolutePathSchema.parse(
    runtimeLayout(workspacePlaces().runtimeDir).environments,
  );
}

function environmentDir(shipped: boolean, ...parts: string[]): AbsolutePath {
  const hash = createHash("sha256");
  for (const part of [String(ENVIRONMENT_FORMAT), ...parts]) {
    hash.update(part);
    hash.update("\0");
  }
  const name = hash.digest("hex").slice(0, 16);
  return AbsolutePathSchema.parse(
    path.join(
      environmentsDir(),
      shipped ? `${SHIPPED_ENVIRONMENT_PREFIX}${name}` : name,
    ),
  );
}

/**
 * The Python environment for a skill's locked dependencies, in the runtime
 * folder's `environments/`, named by the hash of its `uv.lock` and the
 * managed Python's version, so every skill locking the same set shares one,
 * the skills the app ships apart from the workspace's own.
 * Undefined for a skill with no `pyproject.toml` and `uv.lock`.
 */
export async function pythonEnvironmentOf(
  skillDir: string,
): Promise<AbsolutePath | undefined> {
  if (!existsSync(path.join(skillDir, PYTHON_PROJECT_FILE))) {
    return undefined;
  }
  let lockfile: string;
  try {
    lockfile = await fs.readFile(path.join(skillDir, PYTHON_LOCKFILE), "utf8");
  } catch {
    return undefined;
  }
  return environmentDir(
    shippedSkill(skillDir),
    "python",
    MANAGED_PYTHON_VERSION,
    lockfile,
  );
}

/**
 * The folder of a skill the app sets up dependencies for that holds
 * `hostPath`: one the app ships (the runtime folder's `skills/`), a Node
 * skill's built copy (its `environments/`), or one of the workspace's own.
 * A skill from another agent's folder is not one: the app runs none of its
 * declared installs unasked.
 */
export function trustedSkillFolder(hostPath: string): AbsolutePath | undefined {
  const runtime = runtimeLayout(workspacePlaces().runtimeDir);
  for (const root of [
    runtime.skills,
    runtime.environments,
    getWorkspaceSkillsDir(),
  ]) {
    const folder = folderWithin(root, hostPath);
    if (folder) {
      return folder;
    }
  }
  return undefined;
}

/**
 * Whether the skill in `skillDir` is one the app ships, from the runtime
 * folder's `skills/` or built from one there, which no chat can change. Its
 * environments are built from the build folders alone; the workspace's own
 * skills, which any chat can change, are built as the chat's own installs
 * are, into environments of their own.
 */
function shippedSkill(skillDir: string): boolean {
  const runtime = runtimeLayout(workspacePlaces().runtimeDir);
  if (folderWithin(runtime.skills, skillDir)) {
    return true;
  }
  const built = folderWithin(runtime.environments, skillDir);
  return (
    built !== undefined &&
    path.basename(built).startsWith(SHIPPED_ENVIRONMENT_PREFIX)
  );
}

/**
 * The folder directly in `root` that holds `hostPath`, compared as spelled,
 * then where each really is, for a path through a link (the temp folder's
 * `/var` on macOS).
 */
function folderWithin(
  root: string,
  hostPath: string,
): AbsolutePath | undefined {
  const real = canonicalizeThroughMissing(hostPath);
  const realRoot = canonicalizeThroughMissing(root);
  const spellings = [
    { path: hostPath, root },
    ...(real !== null && realRoot !== null
      ? [{ path: real, root: realRoot }]
      : []),
  ];
  for (const spelling of spellings) {
    const name = hostPathWithin(spelling.root, spelling.path)?.split("/")[1];
    if (name) {
      return AbsolutePathSchema.parse(path.join(spelling.root, name));
    }
  }
  return undefined;
}

type PythonEnvironmentResult = { error: VenvError } | { venv: AbsolutePath };

/**
 * Builds a skill's Python environment. The bash worker replaces it with a
 * request to the main thread, so every environment has one builder and the
 * dedupe below covers the worker's requests and `load_skill`'s alike.
 */
let ensurePythonHere = ensurePythonEnvironmentHere;

export function setPythonEnvironmentBuilder(
  next: (request: {
    chatId: ChatId;
    skillDir: AbsolutePath;
  }) => Promise<PythonEnvironmentResult>,
): void {
  ensurePythonHere = next;
}

/**
 * The skill's Python environment, built first when it is missing or its
 * base Python is gone. A wait cut short by `signal` leaves the build
 * running for the next caller.
 */
export function ensurePythonEnvironment({
  chatId,
  signal,
  skillDir,
}: {
  chatId: ChatId;
  signal?: AbortSignal;
  skillDir: AbsolutePath;
}): Promise<PythonEnvironmentResult> {
  return untilAborted(
    ensurePythonHere({ chatId, skillDir }),
    signal,
    (error) => ({
      error,
    }),
  );
}

/**
 * {@link ensurePythonEnvironment} on the thread that builds, with the
 * folder that layers an environment under another
 * ({@link pythonLayerEnv}).
 */
export async function ensurePythonEnvironmentHere({
  chatId,
  skillDir,
}: {
  chatId: ChatId;
  skillDir: AbsolutePath;
}): Promise<PythonEnvironmentResult> {
  const target = await pythonEnvironmentOf(skillDir);
  if (target === undefined) {
    return {
      error: {
        exitCode: 1,
        output: `${skillDir} has no ${PYTHON_PROJECT_FILE} and ${PYTHON_LOCKFILE} to build a Python environment from.\n`,
      },
    };
  }
  const error =
    (await buildOnce(target, hasUsableVenv, (staging) =>
      buildPythonEnvironment({
        chatId,
        shipped: shippedSkill(skillDir),
        skillDir,
        staging,
      }),
    )) ??
    (await buildOnce(
      siteLayerDir(),
      (dir) => existsSync(path.join(dir, SITE_LAYER_FILE)),
      async (staging) => {
        await fs.mkdir(staging, { recursive: true });
        await fs.writeFile(
          path.join(staging, SITE_LAYER_FILE),
          SITE_LAYER_SOURCE,
        );
        return undefined;
      },
    ));
  if (error) {
    return { error };
  }
  await markUsed(target);
  return { venv: target };
}

/**
 * The folder holding the layer's `sitecustomize`, in `environments/` beside
 * the environments it layers, named by its source.
 */
function siteLayerDir(): AbsolutePath {
  return environmentDir(true, "site", SITE_LAYER_SOURCE);
}

/**
 * The variables that put the packages in `sitePackages` after the interpreter's
 * own, in the Python started with them and every Python that one starts:
 * the folder holding the layer's `sitecustomize` ahead of what `PYTHONPATH`
 * was, and the folder it adds.
 */
export function pythonLayerEnv(
  sitePackages: string,
  pythonPath: string | undefined,
): Record<string, string> {
  return {
    [EXTRA_SITE_PACKAGES]: sitePackages,
    PYTHONPATH: [siteLayerDir(), pythonPath]
      .filter(Boolean)
      .join(path.delimiter),
  };
}

/**
 * A Node skill's environment: one built copy of the skill with its
 * packages installed beside its scripts, where Node finds them, named by
 * the hash of the skill's files, so each version of the skill gets its own
 * and every chat shares it, the skills the app ships apart from the
 * workspace's own. Built first when it is missing.
 */
export async function ensureNodeEnvironment({
  chatId,
  signal,
  skillDir,
}: {
  chatId: ChatId;
  signal?: AbortSignal;
  skillDir: AbsolutePath;
}): Promise<{ dir: AbsolutePath } | { error: VenvError }> {
  const shipped = shippedSkill(skillDir);
  const target = await nodeEnvironmentOf(skillDir);
  const error = await untilAborted(
    buildOnce(
      target,
      (dir) => existsSync(path.join(dir, NODE_MODULES)),
      (staging) => buildNodeEnvironment({ chatId, shipped, skillDir, staging }),
    ),
    signal,
    (cancelled) => cancelled,
  );
  if (error) {
    return { error };
  }
  await markUsed(target);
  return { dir: target };
}

async function nodeEnvironmentOf(skillDir: AbsolutePath) {
  return environmentDir(
    shippedSkill(skillDir),
    "node",
    await getSkillPackageFingerprint(skillDir),
  );
}

/**
 * Dates an environment's folder to its last use, which
 * {@link removeUnusedSkillEnvironments} goes by. One that can't be dated
 * still runs.
 */
async function markUsed(environment: AbsolutePath) {
  const now = new Date();
  await fs.utimes(environment, now, now).catch(() => undefined);
}

/**
 * Removes the environments that no skill installed here uses and that
 * nothing has used for two weeks, such as the ones a skill's older versions
 * locked. One needed again is built again. Runs once the app's skills are in
 * place, since a skill missing from its folder counts as not installed.
 */
export async function removeUnusedSkillEnvironments(): Promise<void> {
  const dir = environmentsDir();
  await removeAbandoned(dir);
  const old: AbsolutePath[] = [];
  const names = await fs
    .readdir(dir)
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup, which then removes nothing
    .catch(() => []);
  for (const name of names) {
    const environment = AbsolutePathSchema.parse(path.join(dir, name));
    if (ENVIRONMENT_NAME.test(name) && (await isLongUnused(environment))) {
      old.push(environment);
    }
  }
  if (old.length === 0) {
    return;
  }
  const inUse = await installedSkillEnvironments();
  for (const environment of old) {
    // Read again, since a chat may have used it while the skills were read.
    if (!inUse.has(environment) && (await isLongUnused(environment))) {
      // Windows deletes no program that is running, so what is left of one
      // still running goes at a later launch (`removeAbandoned`).
      await removeEnvironment(environment).catch(() => undefined);
    }
  }
}

async function isLongUnused(environment: AbsolutePath) {
  const stats = await fs.stat(environment).catch(() => undefined);
  return (
    stats !== undefined && Date.now() - stats.mtimeMs > UNUSED_ENVIRONMENT_MS
  );
}

/** Every environment the skills the app ships and the workspace's own run in, built or not. */
async function installedSkillEnvironments(): Promise<Set<AbsolutePath>> {
  const environments = new Set([siteLayerDir()]);
  for (const root of [
    runtimeLayout(workspacePlaces().runtimeDir).skills,
    getWorkspaceSkillsDir(),
  ]) {
    // A folder that is there and can't be read fails the whole cleanup,
    // since its skills would count as gone.
    for (const name of existsSync(root) ? await fs.readdir(root) : []) {
      const skillDir = AbsolutePathSchema.parse(path.join(root, name));
      const python = await pythonEnvironmentOf(skillDir);
      if (python) {
        environments.add(python);
      }
      if (existsSync(path.join(skillDir, NODE_PROJECT_FILE))) {
        environments.add(await nodeEnvironmentOf(skillDir));
      }
    }
  }
  return environments;
}

/**
 * The skill environments `python` runs with, layered so the skill's packages
 * and what `pip install` put in the `.venv` nearest `cwd` are both found:
 *
 * - A script in a skill's folder runs in that skill's environment (`venv`),
 *   with the `.venv` behind it (`layer`), so the skill's own versions win.
 * - Anything else runs in the `.venv`, which the caller finds, with the
 *   environment of the skill loaded last (`loadedSkillDir`) behind it, so
 *   what the agent installed wins; with no `.venv` near, in that skill's
 *   environment itself.
 *
 * It names neither where no skill with an environment is involved, which
 * leaves `python` to the nearest `.venv` or the managed Python.
 */
export async function skillPythonToRun({
  chatId,
  cwd,
  loadedSkillDir,
  script,
  signal,
}: {
  chatId: ChatId;
  cwd: string;
  /** `$INSTRUMENT_SKILL_DIR`, on the host. */
  loadedSkillDir: string | undefined;
  /** The script on the host, where the command runs one. */
  script: string | undefined;
  signal?: AbortSignal;
}): Promise<
  | { error: VenvError }
  | {
      /** The environment whose site-packages go behind the interpreter's. */
      layer?: AbsolutePath;
      /** The skill environment `python` runs in, where it runs in one. */
      venv?: AbsolutePath;
    }
> {
  const withEnvironment = async (hostPath: string | undefined) => {
    const folder =
      hostPath === undefined ? undefined : trustedSkillFolder(hostPath);
    return folder && (await pythonEnvironmentOf(folder)) ? folder : undefined;
  };
  const near = nearestVenv(chatId, cwd);
  const scriptSkill = await withEnvironment(script);
  if (scriptSkill !== undefined) {
    const built = await ensurePythonEnvironment({
      chatId,
      signal,
      skillDir: scriptSkill,
    });
    return "error" in built || near === undefined
      ? built
      : { layer: near, venv: built.venv };
  }
  const loaded = await withEnvironment(loadedSkillDir);
  if (loaded === undefined) {
    return {};
  }
  const built = await ensurePythonEnvironment({
    chatId,
    signal,
    skillDir: loaded,
  });
  if (near === undefined) {
    return built;
  }
  // The agent's own code runs in its `.venv` either way; a skill
  // environment that cannot be built only leaves its packages out.
  return "error" in built ? {} : { layer: built.venv };
}

/**
 * The environment's folder on PATH: `bin` on macOS and Linux, `Scripts` on
 * Windows, as uv lays a virtualenv out.
 */
export function environmentBinDir(venv: AbsolutePath): string {
  return path.dirname(venvPython(venv));
}

// Several chats' first use of one skill land together. Reuse the build in
// flight so two never fill one environment at once.
const building = new Map<AbsolutePath, Promise<undefined | VenvError>>();

/**
 * Builds `target` once when `usable` says it is not: into a folder beside it
 * named for this process, renamed into place only when whole, so a reader
 * never sees half an environment and two app instances building the same one
 * keep whichever lands first.
 */
function buildOnce(
  target: AbsolutePath,
  usable: (dir: AbsolutePath) => boolean,
  build: (staging: AbsolutePath) => Promise<undefined | VenvError>,
): Promise<undefined | VenvError> {
  if (usable(target)) {
    return Promise.resolve(undefined);
  }
  const existing = building.get(target);
  if (existing) {
    return existing;
  }
  const staging = AbsolutePathSchema.parse(
    `${path.join(path.dirname(target), `.${path.basename(target)}`)}.building-${process.pid}-${randomUUID()}`,
  );
  const run = (async (): Promise<undefined | VenvError> => {
    try {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await removeAbandoned(path.dirname(target));
      const failure = await build(staging);
      if (failure) {
        return failure;
      }
      await swapInto(staging, target, usable);
      return undefined;
    } catch (error) {
      return {
        exitCode: 1,
        output: error instanceof Error ? error.message : String(error),
      };
    } finally {
      building.delete(target);
      await fs
        .rm(staging, { force: true, recursive: true })
        .catch(() => undefined);
    }
  })();
  building.set(target, run);
  return run;
}

/**
 * Puts a finished build where it belongs. One already there that works was
 * another instance's, and stays; one that does not (its Python gone) is
 * set aside first and removed after.
 */
async function swapInto(
  staging: AbsolutePath,
  target: AbsolutePath,
  usable: (dir: AbsolutePath) => boolean,
) {
  if (existsSync(target)) {
    if (usable(target)) {
      return;
    }
    await removeEnvironment(target);
  }
  try {
    await fs.rename(staging, target);
  } catch (error) {
    if (!usable(target)) {
      throw error;
    }
  }
}

/** Set aside under another name first, so no reader sees half of one. */
async function removeEnvironment(environment: AbsolutePath) {
  const stale = `${path.join(path.dirname(environment), `.${path.basename(environment)}`)}.stale-${process.pid}-${randomUUID()}`;
  await fs.rename(environment, stale);
  await fs.rm(stale, { force: true, recursive: true });
}

/** What a build or a removal left behind when its process ended mid-way. */
async function removeAbandoned(dir: string) {
  const entries = await fs
    .readdir(dir)
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup, which then removes nothing
    .catch(() => []);
  for (const entry of entries) {
    const pid = /^\..+\.(?:building|stale)-(\d+)-/.exec(entry)?.[1];
    if (pid !== undefined && !processAlive(Number(pid))) {
      await fs
        .rm(path.join(dir, entry), { force: true, recursive: true })
        .catch(() => undefined);
    }
  }
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/**
 * A relocatable virtualenv from the managed Python with the skill's locked
 * dependencies, each checked against the hash its lockfile records, and
 * bytecode compiled, since no chat may write it later. Run as the chat
 * that asked, held to its reach, with the folder being built opened to it:
 * a lockfile can name a package that builds from source. A skill the app
 * ships is built from the build folders' cache, opened to the build alone;
 * the workspace's own, from the chats' cache, as the chat's own installs
 * are.
 */
async function buildPythonEnvironment({
  chatId,
  shipped,
  skillDir,
  staging,
}: {
  chatId: ChatId;
  shipped: boolean;
  skillDir: AbsolutePath;
  staging: AbsolutePath;
}): Promise<undefined | VenvError> {
  const python = await ensureManagedPython();
  if (python) {
    return python;
  }
  const signal = AbortSignal.timeout(BUILD_TIMEOUT_MS);
  const uv = (
    args: string[],
    {
      lockfilePinned = true,
      stdin,
    }: { lockfilePinned?: boolean; stdin?: string } = {},
  ) =>
    runUvCommand({
      args,
      buildFolders: shipped,
      chatId,
      cwd: environmentsDir(),
      lockfilePinned,
      signal,
      stdin,
      writable: [staging],
    });

  const venv = await uv([
    "venv",
    "--relocatable",
    "--python",
    MANAGED_PYTHON_VERSION,
    staging,
  ]);
  if (venv.exitCode !== 0) {
    return { exitCode: venv.exitCode, output: venv.combined };
  }
  const cutoff = await lockCutoff(skillDir);
  const requirements = await uv([
    "export",
    "--locked",
    // Joined, so a value starting with a dash is no option of its own.
    ...(cutoff === undefined ? [] : [`--exclude-newer=${cutoff}`]),
    "--no-dev",
    "--no-emit-project",
    "--project",
    skillDir,
  ]);
  if (requirements.exitCode !== 0) {
    return { exitCode: requirements.exitCode, output: requirements.combined };
  }
  if (!hasRequirements(requirements.stdout)) {
    return undefined;
  }
  const installed = await uv(
    [
      "pip",
      "install",
      "--compile-bytecode",
      "--python",
      venvPython(staging),
      "--require-hashes",
      "--requirement",
      "-",
    ],
    // Whoever wrote a skill the app doesn't ship chose its versions, and
    // nothing says how old they were then, so they wait the week here. A
    // shipped skill's waited it before it was locked.
    { lockfilePinned: shipped, stdin: requirements.stdout },
  );
  if (installed.exitCode === 0) {
    return undefined;
  }
  const isTooNew = !shipped && installed.combined.includes("exclude-newer");
  return {
    exitCode: installed.exitCode,
    output: isTooNew
      ? `${installed.combined.trimEnd()}\n\n${tooNewNote(skillDir)}\n`
      : installed.combined,
  };
}

/** The way past the week's wait, in place of uv's own hint, which is to skip it. */
function tooNewNote(skillDir: AbsolutePath) {
  return `A Python package is installed only once it has been out for a week, and this skill's ${PYTHON_LOCKFILE} names a newer one. Leave the wait in place: \`uv lock --project ${JSON.stringify(skillDir)}\` picks the newest versions that old, after loosening any version ${PYTHON_PROJECT_FILE} asks for that is newer. Then run the script again.`;
}

/**
 * The release cutoff a lockfile was made with, a date or a span, which uv
 * writes into it and then has to be given again to take the lockfile as up
 * to date. One the agent makes always has it, from the shell's own week.
 */
async function lockCutoff(skillDir: AbsolutePath): Promise<string | undefined> {
  const lock = await fs.readFile(path.join(skillDir, PYTHON_LOCKFILE), "utf8");
  // With a span, uv writes a date beside it that means nothing.
  return (/^exclude-newer-span = "([^"]+)"/m.exec(lock) ??
    /^exclude-newer = "([^"]+)"/m.exec(lock))?.[1];
}

function hasRequirements(requirements: string) {
  return requirements.split("\n").some((line) => {
    const trimmed = line.trim();
    return trimmed !== "" && !trimmed.startsWith("#");
  });
}

/**
 * A copy of the skill, less what only its development needs, with its
 * production packages installed in it as its lockfile has them. Held to
 * the asking chat's reach, with the folder being built opened to it. A
 * skill the app ships is built from the build folders' store and config,
 * opened to the build alone; the workspace's own, from the chats', as the
 * chat's own installs are.
 */
async function buildNodeEnvironment({
  chatId,
  shipped,
  skillDir,
  staging,
}: {
  chatId: ChatId;
  shipped: boolean;
  skillDir: AbsolutePath;
  staging: AbsolutePath;
}): Promise<undefined | VenvError> {
  await copySkillFiles(skillDir, staging);
  const installed = await runPnpmCommand({
    args: ["install", "--prod", "--frozen-lockfile"],
    buildFolders: shipped,
    chatId,
    cwd: staging,
    signal: AbortSignal.timeout(BUILD_TIMEOUT_MS),
    writable: [staging],
  });
  if (installed.exitCode !== 0) {
    return {
      exitCode: installed.exitCode,
      output: installed.stdout + installed.stderr,
    };
  }
  // A skill whose only dependencies are for its development installs none,
  // and is still built.
  await fs.mkdir(path.join(staging, NODE_MODULES), { recursive: true });
  return undefined;
}

/**
 * The skill's files: what its own `.gitignore` leaves out stays out (it
 * speaks for what the skill's folder holds besides itself), and so does
 * what only its development needs (`SKILL_COPY_IGNORE`). A link is copied as
 * the file or folder it leads to, and one that leads out of the skill's
 * folder stays out: any chat can put a link in a workspace skill and read the
 * copy, and the app copies as itself, held by no folder rule.
 */
async function copySkillFiles(from: AbsolutePath, to: AbsolutePath) {
  const ignore = (await getIgnore(from)).add(SKILL_COPY_IGNORE);
  const realFrom = await fs.realpath(from);
  await fs.cp(from, to, {
    dereference: true,
    filter: async (source) => {
      const relativePath = normalizePath(path.relative(from, source));
      // A directory-only rule (`build/`) matches only with the trailing
      // slash, and the filter is not told whether `source` is a directory.
      return (
        relativePath === "" ||
        (!ignore.ignores(relativePath) &&
          !ignore.ignores(`${relativePath}/`) &&
          hostPathWithin(realFrom, await fs.realpath(source)) !== null)
      );
    },
    recursive: true,
  });
}

/**
 * Waits for `work` unless `signal` ends the wait first, which leaves the
 * work running for whoever else waits on it.
 */
function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  cancelled: (error: VenvError) => T,
): Promise<T> {
  if (signal === undefined) {
    return work;
  }
  const error = {
    exitCode: 1,
    output: "Setting up the skill's packages was cancelled.\n",
  };
  if (signal.aborted) {
    return Promise.resolve(cancelled(error));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      resolve(cancelled(error));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (reason: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(reason instanceof Error ? reason : new Error(String(reason)));
      },
    );
  });
}
