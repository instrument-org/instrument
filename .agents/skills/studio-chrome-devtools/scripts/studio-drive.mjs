// Drive the running Studio dev app over CDP.
//
// Talks to the debug port directly rather than through the chrome-devtools CLI
// daemon: no socket to go stale when the app restarts, no page ids to be
// invalidated by a reconnect, and a screenshot clip that crops server-side so
// nothing has to redo the device-pixel math. The CLI covers the input side
// perfectly well (it has press_key and type_text); this is about owning the
// lifecycle, not about what it can dispatch.
//
//   node studio-drive.mjs boot --purpose "hotkeys"
//   node studio-drive.mjs state
//   node studio-drive.mjs goto /release-notes
//   node studio-drive.mjs click --text "All file types"
//   node studio-drive.mjs shot out.png --selector '[role=dialog]'
//   node studio-drive.mjs wait 'document.querySelectorAll("webview").length > 0'
//   node studio-drive.mjs rpc workspace.chats.tasks '{"id":"<chat-id>"}'
//   node studio-drive.mjs wait --idle --chat <chat-id> [--task <session-id>]
//   node studio-drive.mjs run sequence.mjs
//   node studio-drive.mjs stop
//
// One command is one process and one connection, which is the right shape for a
// single question and the wrong one for a sequence: the connection costs 3ms and
// the primitive behind it costs under 30ms, while deciding the next command
// costs seconds. `run` is the answer to that -- it hands a script the app from
// studio-app.mjs, so a sequence pays for one decision instead of one per step.
// Reach for it as soon as you know two things you want to do.
//
// Route/modal commands go through `window.__studioDrive`, the dev-only handle
// the renderer attaches (client/lib/studio-drive.ts). `rpc` goes through
// `window.__studioDebug`, the Developer-Mode-gated bridge onto the real oRPC
// client (client/lib/debug-rpc-bridge.ts). Everything else is CDP.
//
// Reach for `rpc` before the DOM whenever the question is about state rather
// than about pixels: whether a turn is still running, what a task holds, what a
// route would return. Reading it out of `document.body.innerText` is a guess
// about rendering; the route is the thing the UI itself renders from.
//
// `boot` starts an instance labeled with a short purpose on a port derived from
// this checkout's path, and every other command reads the record it writes. Two
// things it deliberately does not do:
//
// - Fall back to the conventional 48160. That one is almost always a window a
//   person is using: driving it means their clicks fight yours, their quit ends
//   your run, and your navigation moves the app out from under them.
// - Scan for whatever port happens to be free. Two checkouts booting at once
//   can both see the same port free and both spawn; the one that loses the bind
//   would then connect to the winner's window and drive the wrong app. A port
//   per checkout means they never contend in the first place.
//
// Pass `--port` to target a specific instance on purpose.
//
// An instance booted here freezes its main process and preload scripts at the
// bytes they started with (`DISABLE_DEV_RELAUNCH`), because their hot reload is
// a hard kill of the app and a full reload of the renderer respectively, and in
// this checkout it fires on whatever anyone else is writing. Renderer HMR stays
// on: a hot update rebuilds component state, which a run can re-establish, and
// it is the half that pays for itself when the change is the run's own. Pass
// `--hot` to boot an instance that reloads all three, for a run that is testing
// reload behavior or iterating on main. A hand-started instance -- `pnpm dev`,
// `pnpm studio`, the VS Code launch configs, all of which sit on the
// conventional 48160 -- is untouched by this and hot reloads everything.
// `--frozen` turns off the renderer's HMR and file watching as well, for a run whose
// page must hold still for minutes, as the wireframe kit's snapshot capture: a hot
// update there swaps a component mid-state and a full reload leaves every call into the
// page it threw away waiting forever.
//
//   node studio-drive.mjs boot --hot --purpose "main process"
//
// An instance booted here never comes on screen by itself. Its windows render,
// take input, and answer screenshots off screen, and keep drawing once
// covered, minimized, or on another Space, so a run never has to raise one,
// and the person at the machine keeps their focus and their Space: anything put
// on screen, even without focus, can scroll a display to another Space. A
// person takes one over by clicking its Dock icon. `--visible` puts the window
// up as a hand-started run would, for a run that needs the window's real
// pixels on screen (`screencapture -l`).
//
// `--inspect <port>` also opens the main process's V8 inspector on that port,
// which is what `main-stalls.mjs` measures the main thread through.
// `--inspect-host <port>` opens the workspace host process's on its own port
// (`INSTRUMENT_INSPECT_HOST`), and holds off the heartbeat's kill of a host
// a debugger has stopped.
//
// `--own-privacy` (macOS) boots an instance macOS answers with its own privacy
// grants rather than the terminal's, which otherwise hand it Full Disk Access,
// so a protected folder refuses it and its first read asks the way an
// installed app's does. The grants are the instance's dev Electron clone's,
// under its own bundle identifier (`devBundleId` in dev-supervisor.ts), not a
// signed build's, and they outlive the instance: undo one in System Settings
// or with `tccutil reset All <that identifier>`. Stopping it is the same as
// any other.
//
// `--workspace <fixture>` boots against a disposable workspace built from a
// committed fixture (fixtures/workspaces/) instead of the shared dev
// application-data directory, so a run does not depend on what the developer
// happened to do last, and its agents put finished work in a folder beside it
// rather than the developer's own. Add `--fresh` to rebuild it first. Each
// boot starts with no tabs restored; `--keep-tabs` carries the last run's tabs
// over. The flag belongs on every command of that run, not just `boot`: it
// selects both the port and the instance record, so two workspaces from one
// checkout never collide.
//
//   node studio-drive.mjs boot --purpose "document viewer" --workspace documents
//   node studio-drive.mjs shot task.png --workspace documents
//
// `--feature <name>[,<name>=off]` turns a Labs flag on (or off) in a fixture's
// workspace preferences before the boot, as Settings › Labs would, for a
// flag that takes effect only after a restart. The flag keeps its last
// setting across boots that do not name it.
//
//   node studio-drive.mjs boot --purpose "run cards" --workspace documents --feature run_cards
//
// `--clean-room <name>` boots a blank workspace instead, as a second process on
// the developer's own application data pinned with INSTRUMENT_WORKSPACE: the
// toolchain and caches are already set up, so it starts as fast as the
// developer's instance, and `--with-sign-ins` copies the developer's account and
// keys into it so it can run a real agent turn. The developer's own instance keeps
// its workspace. Like a fixture, each boot starts with no tabs restored
// (`--keep-tabs` carries them over). Clean rooms not booted for a day are
// reaped like fixtures; `--fresh` empties one first.
//
//   node studio-drive.mjs boot --purpose "first chat" --clean-room first-chat --with-sign-ins
//
// `--scenario <name>` boots application data of its own in one app state from
// fixtures/scenarios/<name>.yaml: a workspace, the folder's place, sentinel
// sign-ins and setup's record, rebuilt on every boot. Unlike a fixture it does
// not set SKIP_ONBOARDING, since setup is what most scenarios are about.
// `--account` signs it in too. Like `--workspace`, it belongs on every command.
//
//   node studio-drive.mjs boot --purpose "setup" --scenario beta-tester
//
// `--built <out folder>` boots a production build (`pnpm --filter
// @instrument-org/studio build` with INSTRUMENT_PREVIEW_NAME set, which keeps
// `window.__studioDrive` in it) instead of the dev server: Electron runs the
// folder unpackaged, with this checkout's dependencies and resources beside
// it, so it counts as development to the app and stays off screen. Copy the
// `out` folder somewhere first, since a dev boot of the checkout writes over
// its main and preload. Main and the renderer are fixed at the build's bytes,
// and nothing restarts it when the app asks to (a workspace switch). `stop`
// deletes the copy it ran from, not the folder passed here.
//
//   node studio-drive.mjs boot --purpose "release feel" --workspace documents --as release --built <out folder>
//
// The app window's tabs are each a router of their own: `goto` sends the tab
// up (or, with --new-tab, a new tab) to the route, and `state` reports the tab
// up's route, the tabs and a dialog.

// The repo does not lint `.agents`, so these only ever fire when a changed-file
// pass runs without ignores. None is worth reshaping this file for:
// `sort-modules` would order the declarations alphabetically and leave the
// section banners labeling whatever landed under them; the cache-location
// variables belong to a standalone CLI rather than a turbo task; and `dir` is
// how a path is named everywhere this script reaches, from `chatDir` through
// the workspace's `chatsDir` to the `INSTRUMENT_TEST_COPY` it sets.

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BUILDS_AT_ONCE, holdSlot } from "../../../../scripts/check-slot.ts";
import { DEV_INSTANCE_COLORS } from "../../../../apps/studio/src/shared/dev-instance-colors.ts";
import { SETUP_STEPS } from "../../../../apps/studio/src/shared/setup.ts";
import { registerStub } from "./drive/model-stub.mjs";
import { endTree, treeAlive } from "./drive/process-tree.mjs";
import { routesNear, routesOf } from "./drive/routes.mjs";
import {
  resolveWithin,
  scriptPlaces,
  shortened,
  stoppedLine,
  wordsModule,
} from "./drive/script.mjs";
import {
  callRpc,
  CHECKOUT_CACHE,
  CHECKOUT_KEY,
  checkoutPort,
  connect,
  DriveError,
  driveCacheRoots,
  evaluate,
  fail,
  isAlive,
  isPortLive,
  openCdp,
  readSession,
  REPO_ROOT,
  resolvePort,
  sessionFile,
  sleep,
  STUDIO_DIR,
  waitForDriveHandle,
  writeSession,
} from "./studio-app.mjs";
import { vocabulary, WORD_NAMES } from "./drive/vocabulary.mjs";
import { createWords } from "./drive/words.mjs";

/** Every command, with what it takes, as `help` prints them. */
const COMMANDS = {
  boot: "--purpose <words> [--fresh] [--keep-tabs] [--visible] [--hot | --frozen] [--with-sign-ins | --account <file> | --no-model] [--feature <name>[=off]] [--built <out>] [--own-privacy] [--skip-ai-setup] [--inspect <port>] [--inspect-host <port>] [--port <n>]",
  run: "-e '<words>' | <file> | <scene> | -  [--args <json> | --args @<file>] [--quiet] [--allow-reload] [--slow <rate>] [--page window:<n>] [--purpose <words>, which boots first when nothing is up]",
  words: "the words a run has in scope",
  routes: "[word]  the RPC routes, or those with the word in them",
  rpc: "<route> [json]  a live route answers with its current value",
  state: "",
  goto: "<address> [--new-tab]",
  snapshot: "[selector] [--depth <n>]",
  shot: "[file] [--selector <css>] [--text <name>] [--pad <px>]",
  click: "<name> | --text <name> | --selector <css>  [--double] [--right]",
  type: "<text>",
  press: "<chord>",
  wait: "<page expression> [--timeout <ms>] | --idle [--chat <id>] [--task <session>] [--settle <ms>] [--timeout <ms>]",
  modal: "<name> | --close  with no name, lists them",
  // `eval` under another name, for a harness that refuses any command line
  // containing the word.
  js: "<page expression>",
  eval: "<page expression>",
  bash: "<command> | --file <file>  [--chat <id>] [--task <session>]  in a chat's sandbox",
  port: "",
  status: "this checkout's instances, and the flags that reach each",
  stop: "",
};

// A seeded workspace is rebuilt from its fixture in seconds, so it is cache and
// not data: never in the repo, and never in the shared application-data
// directory where it would mix with someone's real tasks.
const WORKSPACE_CACHE_ROOT = CHECKOUT_CACHE;

// Workspaces nobody has booted in this long are dropped at the next boot,
// because nobody runs a clean command. Losing one costs a reseed, and each is
// most of a gigabyte, so a day of boots under new names is all that is kept.
// One a running instance uses is kept whatever its age (`liveInstanceDirs`).
const WORKSPACE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Names the checkout a cache root belongs to, since the root's own name is only
// a hash of its path.
const CHECKOUT_MARKER = "checkout";
// Installed dependencies in a chat's work folder are the only part that grows --
// to hundreds of megabytes once an agent has run an install in one -- and the
// only part deleting does not invalidate. So they go sooner than the workspace does.
const WORK_ARTIFACT_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const WORK_ARTIFACT_NAMES = new Set([".venv", "node_modules"]);
// Another checkout's cache, once that checkout has gone this long without a
// boot. Its own reaping would have kept at most a day of it.
const IDLE_CHECKOUT_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
// How long a clean room's browser session goes unchanged before its caches are
// emptied. The developer's own app can open a clean room too, and leaves no
// instance record that says so.
const CLEAN_ROOM_CACHE_IDLE_MS = 60 * 60 * 1000;
// What a fixture, clean room or scenario boot needs free on the cache's volume
// before it builds application data there: a full disk fails every process on
// the machine, other sessions' shells included.
const MIN_FREE_GB = Number(process.env.STUDIO_DRIVE_MIN_FREE_GB ?? 15);

// How long a boot waits for the app. An idle computer takes seconds; one
// running several builds and test suites has taken minutes.
const BOOT_TIMEOUT_MS = 300_000;
// How long after its start an unfinished boot can still be waited for.
const STARTING_MAX_MS = 15 * 60 * 1000;

// Every flag any command reads. Anything else that looks like a flag is
// refused, since a dropped flag would quietly drive another instance.
const FLAGS = new Set([
  "--account",
  "--allow-reload",
  "--args",
  "--as",
  "--built",
  "--chat",
  "--clean-room",
  "--close",
  "--depth",
  "--double",
  "--feature",
  "--file",
  "--fresh",
  "--frozen",
  "--hot",
  "--idle",
  "--inspect",
  "--inspect-host",
  "--keep-tabs",
  "--new-tab",
  "--no-model",
  "--out",
  "--own-privacy",
  "--pad",
  "--page",
  "--port",
  "--purpose",
  "--quiet",
  "--right",
  "--scenario",
  "--selector",
  "--settle",
  "--skip-ai-setup",
  "--slow",
  "--task",
  "--text",
  "--timeout",
  "--visible",
  "--with-sign-ins",
  "--workspace",
]);

// The flags among them that take no value, so the word after one is the
// command's own (`run --quiet sequence.js` runs sequence.js).
const SWITCHES = new Set([
  "--allow-reload",
  "--close",
  "--double",
  "--fresh",
  "--frozen",
  "--hot",
  "--idle",
  "--keep-tabs",
  "--new-tab",
  "--no-model",
  "--own-privacy",
  "--quiet",
  "--right",
  "--skip-ai-setup",
  "--visible",
  "--with-sign-ins",
]);

// A shell variable holding flags (`F="--workspace documents"; … $F`) arrives
// as one argument in zsh, which does not split words, so it is split here.
process.argv.splice(
  2,
  Infinity,
  ...process.argv
    .slice(2)
    .flatMap((arg) =>
      /^--[a-z][a-z-]*\s/.test(arg) ? arg.trim().split(/\s+/) : [arg],
    ),
);

// Read off the raw argv rather than the parsed tail: which instance a command
// talks to has to be settled before anything reads a session record.
const WORKSPACE = flag(process.argv, "--workspace");
// `--clean-room <name>` boots a blank workspace on the shared dev application
// data instead (see prepareCleanRoom). Same rule: it belongs on every command.
// `--as` names another one of it, since a name is all a clean room has.
const AS_NAME = flag(process.argv, "--as");
const CLEAN_ROOM_NAME = flag(process.argv, "--clean-room");
const CLEAN_ROOM =
  CLEAN_ROOM_NAME && AS_NAME ? `${CLEAN_ROOM_NAME}-${AS_NAME}` : CLEAN_ROOM_NAME;
// `--scenario <name>` boots application data of its own in one app state
// (fixtures/scenarios/, see prepareScenario). Same rule again.
const SCENARIO = flag(process.argv, "--scenario");
// `--as <name>` is a second instance of the checkout's own workspace or of a
// fixture, for when another session in the same checkout already runs one:
// a port, record and (for a fixture) seeded copy of its own. Same rule: it
// belongs on every command.
const AS = CLEAN_ROOM_NAME ? undefined : AS_NAME;
// What keys the port and the instance record: the fixture, clean room or
// scenario a run is about, or none for the checkout's own instance.
const BASE_INSTANCE =
  WORKSPACE ??
  (CLEAN_ROOM && `clean-room-${CLEAN_ROOM}`) ??
  (SCENARIO && `scenario-${SCENARIO}`);
const INSTANCE = AS ? `${BASE_INSTANCE ?? "dev"}@${AS}` : BASE_INSTANCE;
// Where a fixture is seeded: its own name, or a copy for an `--as` instance,
// since two instances on one application data would both write it.
const FIXTURE_DIR = WORKSPACE && (AS ? `${WORKSPACE}@${AS}` : WORKSPACE);
const INSTANCE_FLAG =
  (WORKSPACE
    ? ` --workspace ${WORKSPACE}`
    : CLEAN_ROOM
      ? ` --clean-room ${CLEAN_ROOM}`
      : SCENARIO
        ? ` --scenario ${SCENARIO}`
        : "") + (AS ? ` --as ${AS}` : "");

/** The `--as` name a purpose suggests, for a refusal to hand over. */
function asNameOf(purpose) {
  return (
    purpose
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, "") || "mine"
  );
}

// --- seeded workspaces -------------------------------------------------

/**
 * Where a fixture's workspace is seeded: its userData, and the home beside it.
 * `dirName` names the directory when it is not the fixture's own (a
 * scenario's).
 */
function fixtureDirs(dirName) {
  const userDataDir = path.join(WORKSPACE_CACHE_ROOT, dirName);
  // The test copy's stand-in home, which the app puts beside its folder: its
  // chats' work folders, their own folders and its finished work, never in
  // the developer's home, so they are reaped and rebuilt with it.
  return { home: `${userDataDir}-home`, userDataDir };
}

/** Runs the seeder for a fixture and answers its JSON summary. */
function runSeeder(name, flags, dirName = name) {
  const { userDataDir } = fixtureDirs(dirName);
  let output;
  try {
    // What `pnpm workspace:seed` runs, without the two pnpm processes and
    // cross-env in front of it, which cost about three seconds a boot.
    output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/seed-workspace.ts",
        "--out",
        userDataDir,
        "--fixture",
        name,
        ...flags,
      ],
      {
        cwd: path.join(REPO_ROOT, "packages/workspace"),
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "development" },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
  } catch {
    fail(`Could not seed workspace "${name}". See the seeder output above.`);
  }

  // The seeder prints its summary last.
  const start = output.indexOf("{");
  if (start === -1) {
    fail(`The seeder printed no summary for "${name}":\n${output}`);
  }
  return JSON.parse(output.slice(start));
}

/** Records that a fixture was used, since reaping goes by mtime. */
function touchFixture(name) {
  const { home, userDataDir } = fixtureDirs(name);
  for (const dir of [userDataDir, home]) {
    try {
      utimesSync(dir, new Date(), new Date());
    } catch {
      // Not made yet, which the next seed does.
    }
  }
}

/**
 * Build (or reuse) the workspace this boot will run against, and hand back the
 * test copy's folder to point `INSTRUMENT_TEST_COPY` at. The seeder is idempotent and
 * fast, so calling it on every boot is cheaper than reasoning about whether the
 * fixture has changed since last time. `dirName` names the directory when it
 * is not the fixture's own (a scenario's).
 */
function prepareWorkspace(name, { dirName = name, features, fresh, keepTabs }) {
  reapStaleWorkspaces();

  const { home, userDataDir } = fixtureDirs(dirName);
  mkdirSync(WORKSPACE_CACHE_ROOT, { recursive: true });

  const result = runSeeder(name, fresh ? ["--fresh"] : [], dirName);

  // Reaping goes by mtime, so record that this workspace was used even when the
  // seeder had nothing to do and the app writes nothing before it is killed.
  touchFixture(dirName);

  reapWorkArtifacts(home);

  const machineDir = workspaceMachineDir(
    userDataDir,
    path.join(userDataDir, "workspace"),
  );
  if (!keepTabs && machineDir) {
    forgetWindows(machineDir);
  }
  if (machineDir) {
    repinSettings(name, machineDir);
  }
  if (features) {
    if (!machineDir) {
      fail(
        `--feature found no machine folder for the ${name} fixture's workspace, which the app makes on its first boot. Boot it once without --feature, stop it, then boot with it.`,
      );
    }
    setFeatures(machineDir, features);
  }

  return { home, tasks: result.tasks, userDataDir };
}

/**
 * Sets Labs flags in the workspace's preferences (`preferences.json` in its
 * machine folder, `features`), each `name` on or `name=off` off, merged over
 * what is there.
 */
function setFeatures(machineDir, features) {
  const file = path.join(machineDir, "preferences.json");
  let current = {};
  try {
    current = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // Not written yet: the flags are the whole file.
  }
  const set = Object.fromEntries(
    features
      .split(",")
      .filter(Boolean)
      .map((entry) => {
        const [name, value] = entry.split("=");
        return [name, value !== "off"];
      }),
  );
  writeFileSync(
    file,
    `${JSON.stringify({ ...current, features: { ...current.features, ...set } }, undefined, "\t")}\n`,
  );
}

/**
 * Forgets the windows a workspace had open: their tabs, their tab groups and
 * where each window stood, all in the `window` folder of its machine folder,
 * which neither the seeder nor a clean room's `--fresh` touches. Without it
 * every tab and group a run opens comes back on every later boot.
 */
function forgetWindows(machineDir) {
  const dir = path.join(machineDir, "window");
  for (const file of ["layout.json", "groups.json", "window-state.json"]) {
    rmSync(path.join(dir, file), { force: true });
  }
  rmSync(path.join(dir, "windows"), { force: true, recursive: true });
}

/**
 * Writes what the fixture's manifest pins (`settings:`, each store's keys in
 * its `<store>.json` in the machine folder) back over the seed on every boot.
 * The seeder writes them only when it builds the workspace, so a run that
 * changed one kept it until the fixture itself changed: turning developer mode
 * off from Settings shut the debug bridge every `rpc` goes through, and no
 * later boot opened it again. Merged, so whatever the app wrote beside a
 * pinned key stays.
 */
function repinSettings(name, machineDir) {
  const manifest = path.join(
    REPO_ROOT,
    "fixtures",
    "workspaces",
    name,
    "manifest.yaml",
  );
  if (!existsSync(manifest)) {
    return;
  }
  // The workspace package's copy, since the repo root has none of its own.
  const yaml = createRequire(
    path.join(REPO_ROOT, "packages", "workspace", "package.json"),
  )("yaml");
  const settings = yaml.parse(readFileSync(manifest, "utf8"))?.settings ?? {};
  for (const [store, pinned] of Object.entries(settings)) {
    const file = path.join(machineDir, `${store}.json`);
    let current = {};
    try {
      current = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      // Not written yet: the pinned keys are the whole file.
    }
    writeFileSync(file, `${JSON.stringify({ ...current, ...pinned }, undefined, "\t")}\n`);
  }
}

/**
 * Writes the developer's API server choice (Settings › Developer, kept in the
 * machine preferences) into application data of the run's own, or clears it
 * there when the developer has none.
 */
function useDevApiServer(userDataDir) {
  const read = (dir) => {
    try {
      return JSON.parse(
        readFileSync(path.join(dir, "machine-preferences.json"), "utf8"),
      );
    } catch {
      return {};
    }
  };
  const { platformApiServer } = read(devUserDataDir());
  const current = read(userDataDir);
  delete current.platformApiServer;
  mkdirSync(userDataDir, { recursive: true });
  writeFileSync(
    path.join(userDataDir, "machine-preferences.json"),
    `${JSON.stringify(
      platformApiServer === undefined
        ? current
        : { ...current, platformApiServer },
      undefined,
      "\t",
    )}\n`,
  );
}

/**
 * This instance's own folder for crash and hang diagnostics, beside the
 * fixture caches and reaped like them once nobody has booted it for a while.
 */
function ownDiagnosticsDir() {
  const dir = path.join(WORKSPACE_CACHE_ROOT, `diagnostics-${INSTANCE ?? "dev"}`);
  mkdirSync(dir, { recursive: true });
  utimesSync(dir, new Date(), new Date());
  return dir;
}

// --- clean rooms -------------------------------------------------------

/**
 * What a new workspace says of its shape, as the app marks one
 * (`NEW_WORKSPACE_MARKS` in the workspace package's `launch/workspaces.ts`).
 */
const NEW_WORKSPACE_MARKS = {
  chatRecordsConverted: true,
  chatSettingsConverted: true,
  formatVersion: 2,
  layoutVersion: 10,
  legacyProjectsMigrated: true,
  settingsVersion: 2,
};

const CLEAN_ROOMS_ROOT = path.join(WORKSPACE_CACHE_ROOT, "clean-rooms");

// The sign-in stores a clean room can start from, as the app names them in a
// workspace's keys folder (workspace-management.ts in Studio). Not the
// ChatGPT account: its refresh token rotates on every use, so a clean room holding
// a copy would sign the developer's own instance out the first time either
// refreshed.
const SIGN_IN_FILES = ["session-dev.json", "providers.json"];

/**
 * The app's folder on this computer for the workspace at `workspaceDir`, where
 * its keys, browser profiles and window state are: `machine/<local id>/` in
 * the application data, by the id the registry there gives it
 * (workspaceMachineDirOf in Studio), or `workspaces-data/<local id>/` while
 * no build since that folder's rename has opened it. Undefined while it is
 * not registered.
 */
function workspaceMachineDir(userDataDir, workspaceDir) {
  let registry;
  try {
    registry = JSON.parse(
      readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
    );
  } catch {
    registry = { workspaces: [] };
  }
  const entry = (registry.workspaces ?? []).find(
    (candidate) =>
      typeof candidate?.path === "string" &&
      path.resolve(userDataDir, candidate.path) === path.resolve(workspaceDir),
  );
  if (typeof entry?.id !== "string") {
    return undefined;
  }
  const current = path.join(userDataDir, "machine", entry.id);
  const former = path.join(userDataDir, "workspaces-data", entry.id);
  return !existsSync(current) && existsSync(former) ? former : current;
}

/**
 * Where a workspace's sign-ins are: in its machine folder, registered or
 * about to be. The one in the application data is `default` either way.
 */
function keysDirOf(userDataDir, workspaceDir) {
  const isDefault =
    path.resolve(workspaceDir) === path.resolve(userDataDir, "workspace");
  return path.join(
    workspaceMachineDir(userDataDir, workspaceDir) ??
      (isDefault
        ? path.join(userDataDir, "machine", "default")
        : unclaimedMachineDir(userDataDir, workspaceDir)),
    "keys",
  );
}

/**
 * The machine folder the app will give a workspace it has not registered
 * yet, cleared for it: a folder left there by a workspace since removed from
 * the registry still names its owner, and the app would set it aside at boot
 * along with any keys put in it, so it is set aside now the way the app does
 * it (settleWorkspace in Studio's workspaces.ts).
 */
function unclaimedMachineDir(userDataDir, workspaceDir) {
  const machineDir = path.join(
    userDataDir,
    "machine",
    unregisteredWorkspaceId(userDataDir, workspaceDir),
  );
  let owner;
  try {
    owner = JSON.parse(
      readFileSync(path.join(machineDir, "owner.json"), "utf8"),
    ).workspaceId;
  } catch {
    return machineDir;
  }
  const aside = `${machineDir}.${owner}`;
  renameSync(machineDir, existsSync(aside) ? `${aside}.${Date.now()}` : aside);
  return machineDir;
}

/**
 * The local id Studio gives a workspace folder it has not registered yet,
 * which names its machine folder: the folder's name, made unique (idForPath
 * in Studio's workspaces.ts). The app adopts a machine folder no workspace
 * owns yet, so keys put there before a first boot are the ones it reads.
 */
function unregisteredWorkspaceId(userDataDir, workspaceDir) {
  let registry;
  try {
    registry = JSON.parse(
      readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
    );
  } catch {
    registry = {};
  }
  // The default workspace's id is taken whether or not it is listed yet,
  // as the app's registry reader has it.
  const taken = new Set([
    "default",
    ...(registry.workspaces ?? []).map((entry) => entry?.id),
  ]);
  const base =
    path
      .basename(workspaceDir)
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .slice(0, 32)
      .replaceAll(/^-|-$/g, "") || "workspace";
  let id = base;
  for (let n = 2; taken.has(id); n++) {
    id = `${base}-${n}`;
  }
  return id;
}

/**
 * The developer's own workspace, as a plain dev run opens it: the registry's
 * active entry, else its default one, else the folder in the application data
 * a first launch makes (chooseWorkspace in Studio's workspaces.ts).
 */
function devWorkspaceDir(userDataDir) {
  let registry;
  try {
    registry = JSON.parse(
      readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
    );
  } catch {
    registry = {};
  }
  const entries = registry.workspaces ?? [];
  const entry =
    entries.find((candidate) => candidate?.id === registry.active) ??
    entries.find((candidate) => candidate?.id === "default");
  return typeof entry?.path === "string"
    ? path.resolve(userDataDir, entry.path)
    : path.join(userDataDir, "workspace");
}

/**
 * The shared dev application-data directory, where the app keeps the
 * developer's default workspace. Mirrors setup-environment.ts.
 */
function devUserDataDir() {
  const suffix = process.env.ELECTRON_DEV_USER_FOLDER_SUFFIX;
  const name = `Instrument (Dev${suffix ? ` (${suffix})` : ""})`;
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Application Support", name);
  }
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA ?? path.join(homedir(), "AppData", "Roaming"),
      name,
    );
  }
  return path.join(
    process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"),
    name,
  );
}

/**
 * Copies the developer's sign-ins into `keysDir` on every boot, so a session
 * the developer's instance renewed since reaches the copy too.
 */
function copyDevSignIns(keysDir) {
  const from = keysDirOf(devUserDataDir(), devWorkspaceDir(devUserDataDir()));
  mkdirSync(keysDir, { recursive: true });
  const found = SIGN_IN_FILES.filter((file) =>
    existsSync(path.join(from, file)),
  );
  if (found.length === 0) {
    console.error(
      `studio-drive: --with-sign-ins found no sign-ins in ${from}, so this instance starts signed out.`,
    );
  }
  for (const file of found) {
    copyFileSync(path.join(from, file), path.join(keysDir, file));
  }
}

/**
 * A blank workspace for this run, kept beside the fixture caches and opened by
 * a second process on the developer's own application data, pinned with
 * INSTRUMENT_WORKSPACE. Unlike a fixture it shares the machine's toolchain and
 * caches, so it boots as fast as the developer's instance does, and with
 * `withSignIns` it can run a real agent turn on the developer's sign-ins. The
 * app lists it in developer settings as agent-made; studio-drive reaps it.
 */
function prepareCleanRoom(name, { keepTabs, purpose, withSignIns }) {
  reapStaleCleanRooms();

  const dir = path.join(CLEAN_ROOMS_ROOT, name);
  const privateDir = path.join(dir, ".instrument");
  const identity = path.join(privateDir, "workspace.json");
  mkdirSync(privateDir, { recursive: true });
  if (!existsSync(identity)) {
    writeFileSync(
      identity,
      `${JSON.stringify(
        {
          color: "purple",
          createdBy: { kind: "agent", purpose },
          // Developer mode, which the developer strip and `rpc` need, is a
          // dev build's default.
          name: `Clean room: ${name}`,
          ...NEW_WORKSPACE_MARKS,
        },
        undefined,
        2,
      )}\n`,
    );
  }
  // What the instance gets as INSTRUMENT_DATA_HOME: a home beside it, as a
  // fixture's test copy has.
  const home = `${dir}-home`;
  mkdirSync(home, { recursive: true });

  if (withSignIns) {
    // Into the clean room's machine folder, which the app adopts at its
    // first boot when it is not registered yet.
    copyDevSignIns(keysDirOf(devUserDataDir(), dir));
  }

  // As for a fixture, each boot starts with no windows from the last.
  const machineDir = workspaceMachineDir(devUserDataDir(), dir);
  if (!keepTabs && machineDir) {
    forgetWindows(machineDir);
  }

  // Reaping goes by mtime, as for fixtures.
  utimesSync(dir, new Date(), new Date());
  utimesSync(home, new Date(), new Date());
  reapWorkArtifacts(home);
  return { dir, home };
}

// --- scenarios ---------------------------------------------------------

const SCENARIOS_DIR = path.join(REPO_ROOT, "fixtures", "scenarios");

// The ChatGPT plan scope a sign-in has to carry for its account to count,
// as the built-in sign-in setup names it (chatgpt-sign-in-setup.ts).
const CHATGPT_PLAN_SCOPE = "chatgpt.tokens.use.direct";

/** The keys a scenario may set, so a typo fails rather than doing nothing. */
const SCENARIO_KEYS = new Set([
  "accountCheck",
  "description",
  "folder",
  "network",
  "notificationAnswer",
  "notifications",
  "outputFolder",
  "setup",
  "signIns",
  "workspace",
]);

/**
 * A real Workers AI key, from the pair the evals read in
 * packages/workspace/.env, so a scenario starts with a key whose models list.
 * Written as a development build keeps the providers store: plain JSON.
 */
function writeWorkersAiKey(keysDir) {
  const env = Object.fromEntries(
    (existsSync(path.join(REPO_ROOT, "packages", "workspace", ".env"))
      ? readFileSync(
          path.join(REPO_ROOT, "packages", "workspace", ".env"),
          "utf8",
        )
      : ""
    )
      .split("\n")
      .map((line) => /^([A-Z_]+)=(.*)$/.exec(line.trim()))
      .filter(Boolean)
      .map(([, key, value]) => [key, value.replace(/^["']|["']$/g, "")]),
  );
  const apiKey = env.CLOUDFLARE_WORKERS_AI_API_KEY;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiKey || !accountId) {
    fail(
      "signIns: workers-ai needs CLOUDFLARE_WORKERS_AI_API_KEY and CLOUDFLARE_ACCOUNT_ID in packages/workspace/.env",
    );
  }
  mkdirSync(keysDir, { recursive: true });
  writeFileSync(
    path.join(keysDir, "providers.json"),
    `${JSON.stringify({
      disabled: [],
      providers: [
        {
          apiKey,
          baseURL: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
          cacheIdentifier: "scenario-workers-ai",
          displayName: "Workers AI",
          id: "scenario-workers-ai",
          type: "openai-compatible",
        },
      ],
    })}\n`,
    { mode: 0o600 },
  );
}

function readScenario(name) {
  const file = path.join(SCENARIOS_DIR, `${name}.yaml`);
  if (!existsSync(file)) {
    const known = existsSync(SCENARIOS_DIR)
      ? readdirSync(SCENARIOS_DIR)
          .filter((entry) => entry.endsWith(".yaml"))
          .map((entry) => entry.replace(/\.yaml$/, ""))
      : [];
    fail(`No scenario "${name}". Scenarios: ${known.join(", ") || "none"}`);
  }
  // The workspace package's copy, since the repo root has none of its own.
  const yaml = createRequire(
    path.join(REPO_ROOT, "packages", "workspace", "package.json"),
  )("yaml");
  const scenario = yaml.parse(readFileSync(file, "utf8")) ?? {};
  const unknown = Object.keys(scenario).filter(
    (key) => !SCENARIO_KEYS.has(key),
  );
  if (unknown.length > 0) {
    fail(`${file} has keys no scenario takes: ${unknown.join(", ")}`);
  }
  for (const step of [
    ...(scenario.setup?.answered ?? []),
    ...(scenario.setup?.addedLater ?? []),
  ]) {
    if (!SETUP_STEPS.includes(step)) {
      fail(
        `${file} names a step setup has no ${JSON.stringify(step)}. Steps: ${SETUP_STEPS.join(", ")}`,
      );
    }
  }
  return scenario;
}

/**
 * Builds a scenario's application data from scratch, so every boot lands in
 * the same state however the last run left it: its workspace (a fixture, or
 * none yet), the folder's place, sentinel sign-ins, and setup's record. What
 * comes from outside the app (macOS's notification answer, the network)
 * comes back as the environment the boot sets.
 */
function prepareScenario(name, { keepTabs }) {
  const scenario = readScenario(name);
  const dirName = `scenario-${name}`;
  const base = path.join(WORKSPACE_CACHE_ROOT, dirName);
  rmSync(base, { force: true, recursive: true });
  rmSync(`${base}-home`, { force: true, recursive: true });
  const seeded = scenario.workspace
    ? prepareWorkspace(scenario.workspace, { dirName, keepTabs })
    : undefined;
  if (!seeded) {
    reapStaleWorkspaces();
    mkdirSync(base, { recursive: true });
  }
  const userDataDir = seeded?.userDataDir ?? base;
  // The workspace's folder: in the app's own data, where a fixture is seeded
  // and where earlier builds kept it, or the folder setup's first step
  // placed it in (`folder: placed`). A scenario with neither has no
  // workspace, as a first launch has none.
  const placed = scenario.folder === "placed";
  if (placed && (seeded || scenario.outputFolder !== undefined)) {
    fail(
      `folder: placed is a first launch's workspace, which has no fixture or earlier folder`,
    );
  }
  if (!seeded && !placed && (scenario.signIns ?? []).length > 0) {
    fail(
      "signIns needs a workspace to sign in to: a fixture, or folder: placed",
    );
  }
  const workspaceDir = placed
    ? path.join(`${userDataDir}-home`, "Documents", "Instrument Dev")
    : path.join(userDataDir, "workspace");

  // Where finished work went. `documents` stands in for the folder in
  // Documents an earlier build sent it to, in the test copy's stand-in home,
  // where a test copy looks for it: never the real one. It is named for the
  // development build (`HOME_FOLDERS`), which looks for its own flavor's
  // folder there as a release build looks for `Instrument`. A Mac always has
  // Documents, so the stand-in home has one too.
  mkdirSync(path.join(`${userDataDir}-home`, "Documents"), { recursive: true });
  if (scenario.outputFolder === "documents") {
    const earlier = path.join(
      `${userDataDir}-home`,
      "Documents",
      "Instrument Dev",
    );
    mkdirSync(path.join(earlier, "Squares"), { recursive: true });
    writeFileSync(path.join(earlier, "Finished before.md"), "# Earlier work\n");
    writeFileSync(
      path.join(earlier, "Squares", "notes.txt"),
      "Red and blue squares, made earlier.\n",
    );
  } else if (scenario.outputFolder !== undefined) {
    fail(`outputFolder takes only "documents", not ${scenario.outputFolder}`);
  }

  if (scenario.folder === "move-pending") {
    // The move Continue on the folder step records before its restart, which
    // this launch makes.
    const target = path.join(`${userDataDir}-home`, "Instrument");
    mkdirSync(target, { recursive: true });
    // A launch has always settled the workspace before a move is asked
    // for, and the launch that makes one opens only a folder with an
    // identity.
    const identity = path.join(workspaceDir, ".instrument", "workspace.json");
    if (!existsSync(identity)) {
      mkdirSync(path.dirname(identity), { recursive: true });
      writeFileSync(identity, `${JSON.stringify({ name: "Default" })}\n`);
    }
    const registryFile = path.join(userDataDir, "workspaces.json");
    let registry = {};
    try {
      registry = JSON.parse(readFileSync(registryFile, "utf8"));
    } catch {
      // None yet: the app registers the default workspace at launch.
    }
    const others = (registry.workspaces ?? []).filter(
      (entry) => entry?.id !== "default",
    );
    const own = (registry.workspaces ?? []).find(
      (entry) => entry?.id === "default",
    );
    writeFileSync(
      registryFile,
      `${JSON.stringify({
        ...registry,
        active: registry.active ?? "default",
        workspaces: [
          ...others,
          {
            path: "workspace",
            ...own,
            id: "default",
            pendingMove: { from: workspaceDir, to: target },
          },
        ],
      })}\n`,
    );
  } else if (placed) {
    // What Continue on setup's first step makes (`placeWorkspace`): a new
    // workspace at the current format in the folder it offers in Documents,
    // registered as the default and opened next.
    mkdirSync(path.join(workspaceDir, ".instrument"), { recursive: true });
    writeFileSync(
      path.join(workspaceDir, ".instrument", "workspace.json"),
      `${JSON.stringify({ name: "Default", ...NEW_WORKSPACE_MARKS })}\n`,
    );
    writeFileSync(
      path.join(userDataDir, "workspaces.json"),
      `${JSON.stringify({
        active: "default",
        workspaces: [{ id: "default", path: workspaceDir }],
      })}\n`,
    );
  } else if (scenario.folder !== undefined && scenario.folder !== "app-data") {
    fail(
      `folder takes "app-data", "move-pending" or "placed", not ${scenario.folder}`,
    );
  }

  for (const signIn of scenario.signIns ?? []) {
    if (signIn === "workers-ai") {
      writeWorkersAiKey(keysDirOf(userDataDir, workspaceDir));
      continue;
    }
    if (signIn !== "chatgpt") {
      fail(`signIns takes "chatgpt" or "workers-ai", not ${signIn}`);
    }
    // A sign-in that passes every check the app makes on disk and fails any
    // real request: the token is not one.
    const keysDir = keysDirOf(userDataDir, workspaceDir);
    mkdirSync(keysDir, { recursive: true });
    writeFileSync(
      path.join(keysDir, "chatgpt-account.json"),
      `${JSON.stringify({
        registrations: {
          "scenario-chatgpt": {
            accessToken: "scenario-sentinel-not-a-token",
            addedAt: Date.now(),
            clientId: "scenario-sentinel",
            email: "scenario@example.com",
            expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
            id: "scenario-chatgpt",
            scopes: ["openid", CHATGPT_PLAN_SCOPE],
            subject: "scenario-sentinel",
          },
        },
      })}\n`,
      { mode: 0o600 },
    );
  }

  if (scenario.setup) {
    // As setup itself writes it (setup-step.ts): finishing answers every
    // step, and `addedLater` takes back the ones a later build added.
    const at = new Date().toISOString();
    const answered = Object.fromEntries(
      (scenario.setup.finished ? SETUP_STEPS : (scenario.setup.answered ?? []))
        .filter((step) => !(scenario.setup.addedLater ?? []).includes(step))
        .map((step) => [step, at]),
    );
    // The workspace's own record, in its machine folder (the default local
    // id's), where setup keeps it.
    const machineDir = path.join(userDataDir, "machine", "default");
    mkdirSync(machineDir, { recursive: true });
    writeFileSync(
      path.join(machineDir, "state.json"),
      `${JSON.stringify({
        setup: {
          answered,
          ...(scenario.setup.finished && { finishedAt: at }),
        },
      })}\n`,
    );
  }

  return {
    env: {
      ...(scenario.notifications && {
        INSTRUMENT_NOTIFICATION_STATUS: scenario.notifications,
      }),
      ...(scenario.notificationAnswer && {
        INSTRUMENT_NOTIFICATION_ANSWER: scenario.notificationAnswer,
      }),
      ...(scenario.network && { INSTRUMENT_NETWORK_STATUS: scenario.network }),
      ...(scenario.accountCheck && {
        INSTRUMENT_ACCOUNT_CHECK: scenario.accountCheck,
      }),
    },
    home: `${userDataDir}-home`,
    userDataDir,
    workspaceDir,
  };
}

// --- accounts --------------------------------------------------------

/**
 * The Instrument account `--account` names: a JSON file with the API to talk
 * to (`api`) and a session token on it (`token`), plus the account's `email`
 * for the record. The platform's own tooling writes these; nothing here
 * knows how the account was made.
 */
function readAccount(file) {
  let account;
  try {
    account = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(`Could not read the account file ${file}: ${error.message}`);
  }
  if (
    typeof account?.token !== "string" ||
    !account.token ||
    !URL.canParse(account.api ?? "")
  ) {
    fail(
      `${file} is not an account file: it needs an \`api\` URL and a \`token\`.`,
    );
  }
  // The app joins paths onto the server, which a query or fragment would
  // swallow: Settings refuses them too (PlatformApiServerSchema).
  const api = new URL(account.api);
  if (!["http:", "https:"].includes(api.protocol) || api.search || api.hash) {
    fail(
      `${file} names an \`api\` the app cannot use: it needs an http(s) address with no query or fragment.`,
    );
  }
  return {
    api: account.api.replace(/\/+$/, ""),
    email: typeof account.email === "string" ? account.email : undefined,
    file: path.resolve(file),
    token: account.token,
  };
}

/**
 * Signs the workspace at `workspaceDir` in as `account`: the session the app
 * reads (plain JSON in a dev build). Replaces any session the workspace held.
 */
function signInAs(account, userDataDir, workspaceDir) {
  const keysDir = keysDirOf(userDataDir, workspaceDir);
  mkdirSync(keysDir, { recursive: true });
  writeFileSync(
    path.join(keysDir, "session-dev.json"),
    `${JSON.stringify({ apiBearerTokens: { [new URL(account.api).origin]: account.token } })}\n`,
    { mode: 0o600 },
  );
}

/**
 * Forgets the registry entries of workspaces the reaping above removed, along
 * with their machine folders and the sign-ins copied there, so Settings doesn't
 * list them as folders it can't find. Only paths under this tool's own cache:
 * a registered folder anywhere else may be on a disk that comes back. Skipped
 * for this boot if the app holds the registry's lock.
 */
function forgetGoneDriveWorkspaces() {
  const userDataDir = devUserDataDir();
  const registryFile = path.join(userDataDir, "workspaces.json");
  const lock = `${registryFile}.lock`;
  const roots = driveCacheRoots().map((root) => `${root}${path.sep}`);
  try {
    writeFileSync(lock, process.pid.toString(), { flag: "wx" });
  } catch {
    return;
  }
  try {
    const registry = JSON.parse(readFileSync(registryFile, "utf8"));
    const isGone = (entry) => {
      const dir = path.resolve(userDataDir, entry.path);
      return roots.some((root) => dir.startsWith(root)) && !existsSync(dir);
    };
    const gone = registry.workspaces.filter(
      (entry) => isGone(entry) && entry.id !== registry.active,
    );
    if (gone.length === 0) {
      return;
    }
    const goneIds = new Set(gone.map((entry) => entry.id));
    // A machine folder the app or `unclaimedMachineDir` set aside is named
    // `<local id>.<owner's workspace id>`, sometimes with a time after it,
    // and holds the same copied sign-ins.
    const goneOwners = new Set(
      gone.map((entry) => entry.workspaceId).filter(Boolean),
    );
    const setAside = readdirSync(path.join(userDataDir, "machine")).filter(
      (name) => goneOwners.has(name.split(".")[1]),
    );
    for (const name of setAside) {
      rmSync(path.join(userDataDir, "machine", name), {
        force: true,
        recursive: true,
      });
    }
    for (const { id } of gone) {
      rmSync(path.join(userDataDir, "machine", id), {
        force: true,
        recursive: true,
      });
      rmSync(path.join(userDataDir, "workspaces-data", id), {
        force: true,
        recursive: true,
      });
    }
    const temporary = `${registryFile}.${process.pid.toString()}.tmp`;
    writeFileSync(
      temporary,
      JSON.stringify(
        {
          ...registry,
          workspaces: registry.workspaces.filter(
            (entry) => !goneIds.has(entry.id),
          ),
        },
        undefined,
        2,
      ),
    );
    renameSync(temporary, registryFile);
  } catch {
    // No registry yet, or one this can't read: the app owns what happens next.
  } finally {
    rmSync(lock, { force: true });
  }
}

function reapStaleCleanRooms() {
  reapGoneCheckouts();
  reapOlderThan(CLEAN_ROOMS_ROOT, WORKSPACE_MAX_AGE_MS, {
    // Its machine folder in the shared application data, whose sign-ins would
    // otherwise outlive it there.
    beforeRemove: (dir) => {
      const machineDir = workspaceMachineDir(devUserDataDir(), dir);
      if (machineDir) {
        rmSync(machineDir, { force: true, recursive: true });
      }
    },
  });
  dropIdleCleanRoomCaches();
}

function reapStaleWorkspaces() {
  reapGoneCheckouts();
  reapOlderThan(WORKSPACE_CACHE_ROOT, WORKSPACE_MAX_AGE_MS, {
    // Its own mtime only moves when a clean room is added or removed; the clean
    // rooms inside are reaped one by one instead.
    keep: new Set([path.basename(CLEAN_ROOMS_ROOT)]),
  });
  dropIdleBrowserCaches();
  dropIdleCleanRoomCaches();
}

/**
 * Drops the caches of checkouts that no longer exist, and of checkouts nobody
 * has booted in `IDLE_CHECKOUT_MAX_AGE_MS`. A checkout's own reaping runs only
 * when it boots, so a worktree removed once it lands, or one left in place and
 * never booted again, would keep its fixtures and clean rooms for good. A root
 * without the marker, or with a running instance, is left alone. With the caches
 * on another volume, the ones in the usual cache folder age out the same way, this
 * checkout's own included.
 */
function reapGoneCheckouts() {
  mkdirSync(WORKSPACE_CACHE_ROOT, { recursive: true });
  writeFileSync(path.join(WORKSPACE_CACHE_ROOT, CHECKOUT_MARKER), REPO_ROOT);
  const entries = driveCacheRoots()
    .filter((parent) => existsSync(parent))
    .flatMap((parent) => readdirSync(parent, { withFileTypes: true }));
  for (const entry of entries) {
    const root = path.join(entry.parentPath, entry.name);
    if (!entry.isDirectory() || root === WORKSPACE_CACHE_ROOT) {
      continue;
    }
    try {
      const checkout = readFileSync(path.join(root, CHECKOUT_MARKER), "utf8");
      if (
        !existsSync(checkout) ||
        (Date.now() - newestChange(root) > IDLE_CHECKOUT_MAX_AGE_MS &&
          !hasLiveInstance(entry.name))
      ) {
        rmSync(root, { force: true, recursive: true });
      }
    } catch {
      // No marker, or another boot reaped it between the listing and the
      // read. Housekeeping must never be what ends a run.
    }
  }
}

/**
 * The cache folders this checkout's running instances use. A folder's mtime
 * moves only when it is booted, so one left running past the age limit would
 * otherwise be reaped under its open app.
 */
/**
 * The latest change to a cache root, its workspaces, or its clean rooms. A
 * boot touches at least one of them.
 */
function newestChange(root) {
  let newest = statSync(root).mtimeMs;
  for (const dir of [root, path.join(root, path.basename(CLEAN_ROOMS_ROOT))]) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const modified = statSync(path.join(dir, name), {
        throwIfNoEntry: false,
      })?.mtimeMs;
      if (modified && modified > newest) {
        newest = modified;
      }
    }
  }
  return newest;
}

/** Whether any instance of the checkout with this cache key is running. */
function hasLiveInstance(checkoutKey) {
  const recordsDir = path.dirname(sessionFile());
  let names;
  try {
    names = readdirSync(recordsDir);
  } catch {
    return false;
  }
  return names.some((name) => {
    if (
      name !== `${checkoutKey}.json` &&
      !(name.startsWith(`${checkoutKey}-`) && name.endsWith(".json"))
    ) {
      return false;
    }
    try {
      const session = JSON.parse(
        readFileSync(path.join(recordsDir, name), "utf8"),
      );
      return Boolean(session.pid) && isAlive(session.pid);
    } catch {
      return false;
    }
  });
}

function liveInstanceDirs() {
  const live = new Set();
  const recordsDir = path.dirname(sessionFile());
  let names;
  try {
    names = readdirSync(recordsDir);
  } catch {
    return live;
  }
  const prefix = `${CHECKOUT_KEY}-`;
  const keepWithSiblings = (dir) => {
    for (const suffix of ["", "-home", "-built"]) {
      live.add(`${dir}${suffix}`);
    }
  };
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) {
      continue;
    }
    let session;
    try {
      session = JSON.parse(readFileSync(path.join(recordsDir, name), "utf8"));
    } catch {
      continue;
    }
    if (!isAlive(session.pid)) {
      continue;
    }
    // A fixture's folder is named as its instance is.
    keepWithSiblings(
      path.join(WORKSPACE_CACHE_ROOT, name.slice(prefix.length, -".json".length)),
    );
    if (session.scenario) {
      keepWithSiblings(
        path.join(WORKSPACE_CACHE_ROOT, `scenario-${session.scenario}`),
      );
    }
    if (session.cleanRoom) {
      keepWithSiblings(session.cleanRoom);
    }
  }
  return live;
}

/**
 * Gives a fixture or scenario the managed Python's base packages another
 * workspace of this checkout already installed, as an APFS clone, so each
 * one costs no disk and no install. The app takes a set its `state.json`
 * names whose folder exists (`python-base.ts`); the only paths baked into a
 * set are in its scripts' launchers, which name the installing workspace's
 * own Python, so they are pointed at this one's. The interpreter itself is not
 * cloned: its library has its folder written into it, and it is small.
 * Anything that fails leaves the app to install the set as it otherwise does.
 */
function cloneTheBasePackages(userDataDir) {
  if (process.platform !== "darwin") {
    return;
  }
  const baseOf = (dir) => path.join(dir, "runtime", "python-base");
  const target = baseOf(userDataDir);
  if (existsSync(target)) {
    return;
  }
  let donor;
  let newest = 0;
  const candidates = [
    devUserDataDir(),
    ...readdirSync(WORKSPACE_CACHE_ROOT).map((name) =>
      path.join(WORKSPACE_CACHE_ROOT, name),
    ),
  ];
  for (const dir of candidates) {
    if (dir === userDataDir) {
      continue;
    }
    try {
      const stateFile = path.join(baseOf(dir), "state.json");
      const { set } = JSON.parse(readFileSync(stateFile, "utf8"));
      const modified = statSync(stateFile).mtimeMs;
      if (set && existsSync(path.join(baseOf(dir), set)) && modified > newest) {
        donor = { dir, set };
        newest = modified;
      }
    } catch {
      // Not installed there.
    }
  }
  if (!donor) {
    return;
  }
  const from = baseOf(donor.dir);
  try {
    mkdirSync(target, { recursive: true });
    execFileSync("cp", [
      "-c",
      path.join(from, "state.json"),
      path.join(target, "state.json"),
    ]);
    execFileSync("cp", [
      "-cR",
      path.join(from, donor.set),
      path.join(target, donor.set),
    ]);
    const fromRuntime = path.join(donor.dir, "runtime");
    const toRuntime = path.join(userDataDir, "runtime");
    const binDir = path.join(target, donor.set, "bin");
    for (const name of existsSync(binDir) ? readdirSync(binDir) : []) {
      const file = path.join(binDir, name);
      // A launcher is a short script, its interpreter named on the `#!` line
      // or, under a `#!/bin/sh` trampoline, on the `exec` line after it.
      const text = readFileSync(file, "latin1");
      if (text.startsWith("#!") && text.includes(fromRuntime)) {
        writeFileSync(file, text.replaceAll(fromRuntime, toRuntime), "latin1");
      }
    }
  } catch {
    rmSync(target, { force: true, recursive: true });
  }
}

/**
 * Empties the app window's HTTP and code caches in this checkout's workspaces
 * that no instance is running: in a dev build they are hundreds of megabytes
 * of Vite modules per workspace, and the next boot refills them.
 */
function dropIdleBrowserCaches() {
  const live = liveInstanceDirs();
  let names;
  try {
    names = readdirSync(WORKSPACE_CACHE_ROOT);
  } catch {
    return;
  }
  for (const name of names) {
    const dir = path.join(WORKSPACE_CACHE_ROOT, name);
    if (live.has(dir)) {
      continue;
    }
    let machines;
    try {
      machines = readdirSync(path.join(dir, "machine"));
    } catch {
      continue;
    }
    for (const machine of machines) {
      dropBrowserCaches(
        path.join(dir, "machine", machine, "browser", "app-session"),
      );
    }
  }
}

function dropBrowserCaches(session) {
  for (const cache of ["Cache", "Code Cache"]) {
    rmSync(path.join(session, cache), { force: true, recursive: true });
  }
}

/**
 * Empties the same caches in every checkout's idle clean rooms. They sit in the
 * developer's application data, not in the clean room, and most clean rooms are
 * booted once from a worktree that never boots again to empty its own.
 */
function dropIdleCleanRoomCaches() {
  const userDataDir = devUserDataDir();
  const driveRoot = path.dirname(WORKSPACE_CACHE_ROOT);
  const live = liveCleanRooms();
  let workspaces;
  try {
    ({ workspaces } = JSON.parse(
      readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
    ));
  } catch {
    return;
  }
  for (const entry of workspaces ?? []) {
    if (typeof entry?.path !== "string") {
      continue;
    }
    const dir = path.resolve(userDataDir, entry.path);
    const rooms = path.dirname(dir);
    if (
      path.basename(rooms) !== path.basename(CLEAN_ROOMS_ROOT) ||
      path.dirname(path.dirname(rooms)) !== driveRoot ||
      live.has(dir)
    ) {
      continue;
    }
    const machineDir = workspaceMachineDir(userDataDir, dir);
    if (!machineDir) {
      continue;
    }
    const session = path.join(machineDir, "browser", "app-session");
    try {
      if (
        Date.now() - lastSessionChange(session) >
        CLEAN_ROOM_CACHE_IDLE_MS
      ) {
        dropBrowserCaches(session);
      }
    } catch {
      // No browser session yet, or another boot is emptying it. Housekeeping
      // must never be what ends a run.
    }
  }
}

/** When a browser session last changed, by its own files and its HTTP cache. */
function lastSessionChange(session) {
  const cacheData = path.join(session, "Cache", "Cache_Data");
  const entries = readdirSync(session).map((name) => path.join(session, name));
  return Math.max(
    ...[session, cacheData, ...entries].map(
      (entry) => statSync(entry, { throwIfNoEntry: false })?.mtimeMs ?? 0,
    ),
  );
}

/** The clean rooms any checkout's running instances use. */
function liveCleanRooms() {
  const live = new Set();
  const recordsDir = path.dirname(sessionFile());
  let names;
  try {
    names = readdirSync(recordsDir);
  } catch {
    return live;
  }
  for (const name of names) {
    if (!name.endsWith(".json")) {
      continue;
    }
    try {
      const session = JSON.parse(
        readFileSync(path.join(recordsDir, name), "utf8"),
      );
      if (session.cleanRoom && isAlive(session.pid)) {
        live.add(session.cleanRoom);
      }
    } catch {
      // Not a session record, or one being written.
    }
  }
  return live;
}

function reapOlderThan(
  root,
  maxAgeMs,
  { beforeRemove = () => {}, keep = new Set() } = {},
) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }

  const live = liveInstanceDirs();
  for (const entry of entries) {
    if (!entry.isDirectory() || keep.has(entry.name)) {
      continue;
    }
    const dir = path.join(root, entry.name);
    if (live.has(dir)) {
      continue;
    }
    try {
      if (Date.now() - statSync(dir).mtimeMs > maxAgeMs) {
        beforeRemove(dir);
        rmSync(dir, { force: true, recursive: true });
      }
    } catch {
      // Another boot in this checkout reaped it between the listing and the
      // stat. Housekeeping must never be what ends a run.
    }
  }
}

/**
 * Drops installed dependencies a live agent run left at the top of a chat's
 * work folder, where its first `pip install` and `pnpm add` put them. A seeded
 * transcript never creates these, so a workspace only used for driving stays in
 * the low megabytes and this finds nothing.
 */
function reapWorkArtifacts(home) {
  for (const workDir of workDirs(home)) {
    for (const name of WORK_ARTIFACT_NAMES) {
      const dir = path.join(workDir, name);
      try {
        if (Date.now() - statSync(dir).mtimeMs > WORK_ARTIFACT_MAX_AGE_MS) {
          rmSync(dir, { force: true, recursive: true });
        }
      } catch {
        // Not there, which is the normal case.
      }
    }
  }
}

/**
 * Every chat's work folder under a home the instance was given
 * (INSTRUMENT_DATA_HOME): `<data folder>/work/<workspace>/<chat id>/`, the
 * data folder being the flavor's (`.instrument-dev` for a dev build;
 * HOME_FOLDERS in the shared package). A chat's tasks work in its folder.
 */
function workDirs(home) {
  const children = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(dir, entry.name));
    } catch {
      return [];
    }
  };
  return children(home)
    .filter((dir) => path.basename(dir).startsWith("."))
    .flatMap((dataDir) => children(path.join(dataDir, "work")))
    .flatMap(children);
}

// --- lifecycle ---------------------------------------------------------

/**
 * Whether the app answering on `port` runs this checkout's code: a dev
 * renderer loads its dependencies from the checkout's own folder, by its
 * path.
 */
async function servesThisCheckout(port) {
  let cdp;
  try {
    cdp = await openCdp(`http://127.0.0.1:${port}`);
    const sources = await evaluate(
      cdp,
      'performance.getEntriesByType("resource").map((entry) => entry.name)',
    );
    const own = `/@fs${REPO_ROOT.split(path.sep).join("/")}/`;
    return sources.some((source) => {
      try {
        return decodeURIComponent(new URL(source).pathname).startsWith(own);
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  } finally {
    cdp?.close();
  }
}

/**
 * Fails the boot when the volume the caches live on has less than
 * `MIN_FREE_GB` free, naming what can go. Measured on the nearest folder that
 * exists, since the first boot of a checkout has not made its own yet.
 */
function refuseWhenDiskIsLow() {
  const caches = path.dirname(WORKSPACE_CACHE_ROOT);
  let dir = WORKSPACE_CACHE_ROOT;
  while (!existsSync(dir) && path.dirname(dir) !== dir) {
    dir = path.dirname(dir);
  }
  const { bavail, bsize } = statfsSync(dir);
  const freeGb = (Number(bavail) * Number(bsize)) / 1024 ** 3;
  if (freeGb >= MIN_FREE_GB) {
    return;
  }
  fail(
    `Only ${freeGb.toFixed(1)} GB is free on the volume with studio-drive's caches, under the ${MIN_FREE_GB} GB a boot needs (STUDIO_DRIVE_MIN_FREE_GB sets it).\n` +
      `Each checkout's caches are a folder in ${caches}, named by a hash of its path, with a \`checkout\` file naming the checkout. ` +
      `Inside, \`scenario-<name>\` (with its \`-home\`), each fixture's folder and \`clean-rooms/<name>\` are rebuilt on the next boot, so they can go once their instance is stopped (\`studio-drive.mjs stop --scenario <name>\`, \`--workspace <fixture>\` or \`--clean-room <name>\`, run from that checkout). ` +
      `Never delete one whose instance is running.`,
  );
}

async function cmdBoot(
  explicitPort,
  {
    account: accountFile,
    built,
    features,
    fresh,
    frozen,
    hot,
    inspect,
    inspectHost,
    keepTabs,
    noModel,
    ownPrivacy,
    purpose: rawPurpose,
    skipAISetup,
    visible,
    withSignIns,
  },
) {
  const purpose = normalizePurpose(rawPurpose);
  forgetGoneDriveWorkspaces();
  if ([WORKSPACE, CLEAN_ROOM, SCENARIO].filter(Boolean).length > 1) {
    fail(
      "Pass one of --workspace, --clean-room or --scenario: a fixture and a scenario bring their own application data, a clean room uses yours.",
    );
  }
  if (withSignIns && !WORKSPACE && !CLEAN_ROOM) {
    fail(
      "--with-sign-ins copies your sign-ins into a fixture (--workspace) or a clean room (--clean-room). Your own workspace has them already, and a scenario names its own (signIns in its file).",
    );
  }
  if (features && !WORKSPACE) {
    fail("--feature sets a flag in a fixture's workspace (--workspace).");
  }
  if (withSignIns && accountFile) {
    fail("Pass --with-sign-ins or --account, not both: each brings the session the instance runs on.");
  }
  if (AS && SCENARIO) {
    fail(
      "--as is for a second instance of a fixture, a clean room or your own workspace. A scenario is rebuilt on every boot, so stop the running one first.",
    );
  }
  if (AS_NAME && !/^[a-z0-9][a-z0-9-]*$/.test(AS_NAME)) {
    fail(`--as takes lowercase letters, digits and dashes; got ${JSON.stringify(AS_NAME)}.`);
  }
  if (accountFile && !WORKSPACE && !CLEAN_ROOM && !SCENARIO) {
    fail(
      "--account signs a disposable workspace in, so it needs --workspace, --clean-room or --scenario: your own workspace keeps your own sign-in.",
    );
  }
  if (noModel && !WORKSPACE && !CLEAN_ROOM) {
    fail("--no-model is for a fixture (--workspace) or a clean room (--clean-room), which otherwise boot with a stand-in model.");
  }
  const account = accountFile ? readAccount(accountFile) : undefined;
  // A fixture or clean room with no sign-ins of its own opens on a stand-in
  // model, as a person with a provider sees the app; --no-model keeps the
  // empty state, for checking it.
  const standIn = Boolean((WORKSPACE || CLEAN_ROOM) && !withSignIns && !account && !noModel);
  const existing = readSession(INSTANCE);
  // A boot whose command gave up or was ended before the app came up leaves
  // the app starting, and its record without the load a finished boot writes.
  if (existing && isStarting(existing)) {
    if (existing.purpose !== purpose) {
      fail(
        `An instance labeled ${JSON.stringify(existing.purpose)} is still starting here, on port ${existing.port}.\n` +
          `If it is another session's, boot one of your own: pass \`--as ${asNameOf(purpose)}\` on this boot and every command after it. ` +
          `If it is yours, boot it with its own purpose to wait for it, or run \`studio-drive.mjs stop${INSTANCE_FLAG}\`.`,
      );
    }
    console.error(
      `studio-drive: the instance on port ${existing.port} is still starting; waiting for it.`,
    );
    return waitForBoot(existing, { standIn });
  }
  if (existing && (await isPortLive(existing.port))) {
    // The port comes from a hash with a few hundred values, so a live one
    // may be another checkout's instance that took it after this one's
    // stopped. Reused only once it is seen to run this checkout's code.
    // A built instance serves files, not this checkout's dev server, so it
    // is known by the process this checkout started still holding the port.
    if (
      !(existing.built
        ? isAlive(existing.pid)
        : await servesThisCheckout(existing.port))
    ) {
      fail(
        `Port ${existing.port} answers, but not with this checkout's app, so the instance recorded for it is gone.\n` +
          `Delete its record, ${sessionFile(INSTANCE)}, rather than running stop, which signals the recorded process. Then boot with --port to pick another port.`,
      );
    }
    // Which API an instance talks to is fixed when its dev server starts.
    if ((existing.account?.file ?? undefined) !== account?.file) {
      fail(
        `The running instance on port ${existing.port} is signed in ${existing.account ? `as ${existing.account.email ?? existing.account.file}` : "as its workspace was"}, not as this boot asks.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it again.`,
      );
    }
    if (fresh) {
      fail(
        `--fresh rebuilds the workspace on disk and the instance on port ${existing.port} has it open.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\` first.`,
      );
    }
    if (existing.purpose !== purpose) {
      fail(
        `The running instance is labeled ${JSON.stringify(existing.purpose ?? "unlabeled")}, not ${JSON.stringify(purpose)}.\n` +
          `If it is another session's, leave it running and boot one of your own: pass \`--as ${asNameOf(purpose)}\` on this boot and every command after it. ` +
          `If it is yours, run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it with the new purpose.`,
      );
    }
    // Reload behavior is fixed when the dev server starts, so it is the running
    // instance's and not this command's. Said out loud rather than silently
    // ignored: a run that asked for one mode and got the other would otherwise
    // discover it as an app that did or did not restart when it expected.
    // Skipped when the record predates the field, since which mode that
    // instance is in is exactly what it does not say.
    if (Boolean(existing.ownPrivacy) !== Boolean(ownPrivacy)) {
      fail(
        `The running instance on port ${existing.port} was booted ${existing.ownPrivacy ? "with" : "without"} --own-privacy.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it the other way.`,
      );
    }
    if (Boolean(existing.withSignIns) !== Boolean(withSignIns)) {
      fail(
        `The running instance on port ${existing.port} was booted ${existing.withSignIns ? "with" : "without"} --with-sign-ins.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it the other way.`,
      );
    }
    if (visible && existing.offScreen) {
      fail(
        `The running instance on port ${existing.port} was booted without --visible, so it stays off screen until someone clicks its Dock icon.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it with --visible.`,
      );
    }
    if (existing.hot !== undefined && existing.hot !== hot) {
      console.error(
        `studio-drive: reusing the instance on port ${existing.port}, which was booted ` +
          `${existing.hot ? "with" : "without"} main/preload hot reload. Stop it first to boot the other way.`,
      );
    }
    if (WORKSPACE) {
      // The seed the instance has open must still be what the fixture and
      // the seeder build, or the run drives a workspace nobody committed.
      if (!runSeeder(WORKSPACE, ["--check"], FIXTURE_DIR).current) {
        fail(
          `The fixture "${WORKSPACE}" or the seeder changed since the instance on port ${existing.port} was seeded.\n` +
            `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot again to reseed it.`,
        );
      }
      touchFixture(FIXTURE_DIR);
    }
    if (Boolean(existing.standIn) !== standIn && existing.standIn !== undefined) {
      fail(
        `The running instance on port ${existing.port} was booted ${existing.standIn ? "with" : "without"} a stand-in model.\n` +
          `Run \`studio-drive.mjs stop${INSTANCE_FLAG}\`, then boot it the other way.`,
      );
    }
    if (standIn && !(existing.standIn?.pid && isAlive(existing.standIn.pid))) {
      const cdp = await openCdp(`http://127.0.0.1:${existing.port}`);
      try {
        const revived = { ...existing, standIn: await startStandIn(cdp, existing.pid) };
        writeSession(INSTANCE, revived);
        return { ...revived, reused: true };
      } finally {
        cdp.close();
      }
    }
    return { ...existing, reused: true };
  }

  const port = explicitPort ? Number(explicitPort) : checkoutPort(INSTANCE);
  // Refuse rather than scanning for the next free port. Scanning is what makes
  // this dangerous: two checkouts booting at once can both see a port free,
  // both spawn, and the one that loses the bind then connects to the winner's
  // window and drives the wrong app believing it is its own.
  //
  // Checked before the workspace is built so a boot that cannot proceed does
  // not pay for a seed first.
  if (await isPortLive(port)) {
    fail(
      `Port ${port} belongs to this instance but something is already on it, with no record of it here.\n` +
        `If it is another session's, boot one of your own: pass \`--as ${asNameOf(purpose)}\` on this boot and every command after it. ` +
        `If it is a window someone left open, quit it; --port targets a port deliberately.`,
    );
  }

  if (WORKSPACE || CLEAN_ROOM || SCENARIO) {
    refuseWhenDiskIsLow();
  }
  const workspace = WORKSPACE
    ? prepareWorkspace(WORKSPACE, { dirName: FIXTURE_DIR, features, fresh, keepTabs })
    : undefined;
  if (CLEAN_ROOM && fresh) {
    for (const dir of [
      path.join(CLEAN_ROOMS_ROOT, CLEAN_ROOM),
      path.join(CLEAN_ROOMS_ROOT, `${CLEAN_ROOM}-home`),
    ]) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
  const cleanRoom = CLEAN_ROOM
    ? prepareCleanRoom(CLEAN_ROOM, { keepTabs, purpose, withSignIns })
    : undefined;
  const scenario = SCENARIO
    ? prepareScenario(SCENARIO, { keepTabs })
    : undefined;
  for (const prepared of [workspace, scenario]) {
    if (prepared) {
      cloneTheBasePackages(prepared.userDataDir);
    }
  }
  if (workspace && !account) {
    const keysDir = keysDirOf(
      workspace.userDataDir,
      path.join(workspace.userDataDir, "workspace"),
    );
    if (withSignIns) {
      copyDevSignIns(keysDir);
    } else {
      // An earlier boot's copy of the developer's session, which this boot
      // does not mark as shared: signing out would end it for real.
      for (const file of SIGN_IN_FILES) {
        rmSync(path.join(keysDir, file), { force: true });
      }
    }
  }
  // A fixture or scenario has application data of its own, which names no
  // API server, so the build default (a local server that is usually not
  // running) would answer. It talks to the one the developer's instance
  // does instead; `--account` names its own.
  const ownUserDataDir = workspace?.userDataDir ?? scenario?.userDataDir;
  if (ownUserDataDir && !account) {
    useDevApiServer(ownUserDataDir);
  }
  if (account) {
    if (scenario) {
      signInAs(account, scenario.userDataDir, scenario.workspaceDir);
    } else if (workspace) {
      signInAs(
        account,
        workspace.userDataDir,
        path.join(workspace.userDataDir, "workspace"),
      );
    } else if (cleanRoom) {
      signInAs(account, devUserDataDir(), cleanRoom.dir);
    }
  }

  const file = sessionFile(INSTANCE);
  mkdirSync(path.dirname(file), { recursive: true });
  const color = pickColor(purpose, file);
  const logFile = file.replace(/\.json$/, ".log");
  const log = openSync(logFile, "a");

  // What `pnpm dev` expands to, minus the two node processes that expansion
  // costs: `pnpm run` plus `cross-env` add about half a second to every boot
  // and nothing else. Keep this in step with the `dev` script in
  // apps/studio/package.json, which is the thing it is standing in for.
  //
  // Through the dev supervisor, which starts electron-vite again when the app
  // restarts itself (a workspace switch), so this pid stays the instance's
  // across one and the CDP port comes back on the same number.
  const builtDir = built
    ? assembleBuilt(built, builtCopyDir())
    : undefined;
  // The dev server builds the app as it starts, so a boot takes the turn a
  // build does (scripts/build-turn.ts), and gives it back once the app is up
  // from that build or this command ends.
  const releaseBuildTurn = builtDir
    ? undefined
    : await holdSlot("builds", BUILDS_AT_ONCE, 300);
  const child = spawn(
    builtDir ? electronBinary() : process.execPath,
    builtDir
      ? [
          builtDir,
          `--remote-debugging-port=${port}`,
          ...(inspect ? [`--inspect=${inspect}`] : []),
        ]
      : [
          path.join(STUDIO_DIR, "scripts/dev-supervisor.ts"),
          "dev",
          "--sourcemap",
          ...(inspect ? ["--inspect", inspect] : []),
        ],
    {
      cwd: builtDir ?? STUDIO_DIR,
      detached: true,
      env: {
        ...process.env,
        // Main and preload stay at the bytes this boot builds, so nobody else's
        // write kills the app or reloads the renderer under a run. `--hot` opts
        // back into electron-vite's default. See the header for why the
        // renderer is not included.
        DISABLE_DEV_RELAUNCH: hot ? undefined : "true",
        // `--frozen` stills the renderer too, for a run that can't afford a reload.
        DISABLE_DEV_HMR: frozen && !hot ? "true" : undefined,
        // Set by some editor integrations; leaving it on makes Electron run as
        // plain Node and exit without ever opening a window.
        ELECTRON_RUN_AS_NODE: undefined,
        INSTRUMENT_INSPECT_HOST: inspectHost,
        NODE_OPTIONS: "--enable-source-maps",
        // `pnpm run` puts these in front of PATH, and a booted app inherits it
        // all the way down to the commands an agent runs. Kept identical so a
        // driven instance resolves binaries the way a hand-started one does.
        PATH: [
          path.join(STUDIO_DIR, "node_modules/.bin"),
          path.join(REPO_ROOT, "node_modules/.bin"),
          process.env.PATH,
        ].join(path.delimiter),
        REMOTE_DEBUGGING_PORT: String(port),
        STUDIO_DRIVE_COLOR: color,
        STUDIO_OWN_PRIVACY: ownPrivacy ? "1" : undefined,
        STUDIO_DRIVE_PURPOSE: purpose,
        // Its modified time is when a command last drove the instance, which
        // the supervisor stops it by once it has been idle for hours.
        STUDIO_DRIVE_SESSION_FILE: file,
        STUDIO_DRIVE_VISIBLE: visible ? "1" : undefined,
        // A seeded workspace has no provider credentials and must not: they
        // cannot be committed. Without this the app opens on setup, and a
        // run that skips setup names the workspace setup would have chosen.
        ...(workspace && {
          INSTRUMENT_TEST_COPY: workspace.userDataDir,
          SKIP_ONBOARDING: "true",
        }),
        // Pinned rather than switched to, so the developer's own instance keeps
        // opening the workspace it had. Setup's record is the developer's
        // application data's, so setup stays out of the way whatever it says.
        ...(cleanRoom && {
          INSTRUMENT_DATA_HOME: cleanRoom.home,
          INSTRUMENT_WORKSPACE: cleanRoom.dir,
          SKIP_ONBOARDING: "true",
        }),
        // A scenario is about the state setup reads, so setup decides.
        ...(scenario && {
          ...scenario.env,
          INSTRUMENT_TEST_COPY: scenario.userDataDir,
          SKIP_ONBOARDING: undefined,
        }),
        // Setup passes over the AI provider step, so a first launch walks the
        // rest of setup without connecting an AI. Development builds only.
        ...(skipAISetup && { SKIP_AI_SETUP: "true" }),
        // The account's API, over the build's (electron-vite takes a variable
        // already in the environment over the .env files) and over the server
        // chosen in Settings, which every dev instance on the machine shares.
        ...(account && {
          INSTRUMENT_PLATFORM_API: account.api,
          MAIN_VITE_APP_API_BASE_URL: account.api,
        }),
        // An instance on the developer's application data keeps its crash
        // and hang diagnostics apart, so it never reports the developer's
        // crashes as its own, nor the developer's bell its.
        ...(!workspace &&
          !scenario && {
            INSTRUMENT_DIAGNOSTICS_DIR: ownDiagnosticsDir(),
          }),
        // The developer's session copied in: signing out there forgets the
        // copy and leaves the developer signed in.
        ...(withSignIns && { INSTRUMENT_SHARED_SESSION: "true" }),
      },
      stdio: ["ignore", log, log],
    },
  );
  child.unref();

  const session = {
    ...(built && { built: path.resolve(built) }),
    color,
    hot: Boolean(hot),
    ...(inspect && { inspectPort: Number(inspect) }),
    logFile,
    ...(!visible && { offScreen: true }),
    ...(ownPrivacy && { ownPrivacy: true }),
    ...(withSignIns && { withSignIns: true }),
    // What every later command passes to reach this instance.
    flags: INSTANCE_FLAG.trim(),
    pid: child.pid,
    port,
    purpose,
    startedAt: new Date().toISOString(),
    // Until the app is up, so a boot run again waits for this one.
    starting: true,
    ...(workspace && { tasks: workspace.tasks, workspace: WORKSPACE }),
    ...(cleanRoom && { cleanRoom: cleanRoom.dir }),
    ...(scenario && { scenario: SCENARIO }),
    ...(account && {
      account: { api: account.api, email: account.email, file: account.file },
    }),
  };
  writeSession(INSTANCE, session);
  return waitForBoot(session, { onPort: releaseBuildTurn, standIn });
}

/** Whether a recorded instance's boot never finished and its process still runs. */
function isStarting(session) {
  return (
    session.starting === true &&
    isAlive(session.pid) &&
    Date.now() - Date.parse(session.startedAt) < STARTING_MAX_MS
  );
}

/** The end of an instance's log, for a boot that did not come up. */
function logEnd(logFile) {
  try {
    const lines = readFileSync(logFile, "utf8").trimEnd().split("\n");
    return `Its log, ${logFile}, ends:\n${lines
      .slice(-12)
      .map((line) => `  ${line.slice(0, 300)}`)
      .join("\n")}`;
  } catch {
    return `Its log is ${logFile}.`;
  }
}

/**
 * Waits for a started instance to be drivable, and records it as booted.
 * `onPort` runs once its debug port answers.
 */
async function waitForBoot({ starting: _starting, ...session }, { onPort, standIn }) {
  const { logFile, pid, port } = session;
  // Ready means the renderer has attached its handle, not that the port
  // answers: the debug endpoint is up well before the app can be driven.
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  for (;;) {
    // If the process we started is gone, whatever answers on this port is not
    // ours -- most likely we lost the bind and something else took it.
    if (!isAlive(pid)) {
      fail(`Studio exited during startup. ${logEnd(logFile)}`);
    }
    if (await isPortLive(port)) {
      onPort?.();
      try {
        const cdp = await openCdp(`http://127.0.0.1:${port}`);
        try {
          await waitForDriveHandle(cdp);
          if (standIn) {
            // Another command waiting on this boot may have started it.
            session.standIn =
              readSession(INSTANCE)?.standIn ?? (await startStandIn(cdp, pid));
          }
          // The handle comes before the screen: the restored tabs, their first
          // reads and the dev server's first transforms are still under way.
          // Ready is once the window has settled, as each word waits for.
          await evaluate(cdp, "window.__studioDrive.settled({ capMs: 60000 })").catch(() => {});
          // Seeded here so the first command after a boot compares against this
          // load rather than reporting it as a reload.
          const load = await evaluate(
            cdp,
            "window.__studioDrive?.load?.() ?? null",
          );
          const booted = { ...session, ...(load && { load }) };
          writeSession(INSTANCE, booted);
          return { ...booted, reused: false };
        } finally {
          cdp.close();
        }
      } catch {
        // Renderer not serving a target yet; keep waiting. A launch that
        // refused its workspace never serves one, only its own window, which
        // is drivable as it is.
        try {
          (
            await openCdp(`http://127.0.0.1:${port}`, { page: "refusal" })
          ).close();
          writeSession(INSTANCE, session);
          return { ...session, refusal: true, reused: false };
        } catch {
          // Not that either.
        }
      }
    }
    if (Date.now() > deadline) {
      fail(
        `Studio did not become drivable within ${BOOT_TIMEOUT_MS / 1000} s, and is still starting. Run the same boot again to go on waiting for it, or \`studio-drive.mjs stop${INSTANCE_FLAG}\`.\n${logEnd(logFile)}`,
      );
    }
    // Polled tightly rather than on a lazy interval. The debug port comes up
    // partway through a boot that only takes a few seconds, so a coarse
    // interval spends most of its last sleep with the app already sitting
    // there waiting to be driven -- and that shows up as boot time in every
    // measurement anyone takes through this script.
    await sleep(100);
  }
}

/** Where this instance's copy of a build goes. */
function builtCopyDir() {
  return path.join(WORKSPACE_CACHE_ROOT, `${INSTANCE ?? "dev"}-built`);
}

/**
 * The folder Electron runs a built `out` from: a clone of it with this
 * checkout's package.json, dependencies and resources beside it, as in
 * apps/studio. Refused for a build without a preview name, which has no
 * `window.__studioDrive` and would take the installed app's links.
 */
function assembleBuilt(out, dir) {
  const main = path.join(out, "main");
  if (!existsSync(path.join(main, "index.js"))) {
    fail(`${out} has no built main process (main/index.js).`);
  }
  const named = readdirSync(main).some(
    (file) =>
      file.endsWith(".js") &&
      /previewName:\s*["`][^"`]+["`]/.test(readFileSync(path.join(main, file), "utf8")),
  );
  if (!named) {
    fail(
      `${out} was built without INSTRUMENT_PREVIEW_NAME, so it has no window.__studioDrive and would answer the installed app's links. Build with INSTRUMENT_PREVIEW_NAME=<name>.`,
    );
  }
  rmSync(dir, { force: true, recursive: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("cp", [
    process.platform === "darwin" ? "-cR" : "-R",
    path.resolve(out),
    path.join(dir, "out"),
  ]);
  copyFileSync(path.join(STUDIO_DIR, "package.json"), path.join(dir, "package.json"));
  for (const name of ["node_modules", "resources", "build"]) {
    symlinkSync(path.join(STUDIO_DIR, name), path.join(dir, name));
  }
  return dir;
}

/** This checkout's Electron executable. */
function electronBinary() {
  return path.join(
    STUDIO_DIR,
    "node_modules",
    "electron",
    "dist",
    ...(process.platform === "darwin"
      ? ["Electron.app", "Contents", "MacOS", "Electron"]
      : [process.platform === "win32" ? "electron.exe" : "electron"]),
  );
}

/**
 * Starts the instance's stand-in model, a process that serves until `watchPid`
 * (the instance's dev server) is gone, and makes it the instance's provider
 * and default model. Answers the process's pid and address.
 */
async function startStandIn(cdp, watchPid) {
  const child = spawn(
    process.execPath,
    [path.join(path.dirname(fileURLToPath(import.meta.url)), "drive", "stand-in-server.mjs"), String(watchPid)],
    { detached: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  const line = await new Promise((resolve, reject) => {
    let text = "";
    child.stdout.on("data", (data) => {
      text += data;
      if (text.includes("\n")) {
        resolve(text.slice(0, text.indexOf("\n")));
      }
    });
    child.on("exit", () => reject(new Error("The stand-in model exited before it served.")));
  });
  child.stdout.destroy();
  child.unref();
  const stub = JSON.parse(line);
  await registerStub((route, input) => callRpc(cdp, route, input), stub, "Studio drive stand-in");
  return { baseURL: stub.baseURL, pid: child.pid };
}

/**
 * Ends the instance and returns once its processes are gone and its port
 * answers no more, so a boot straight after it finds the port free. A group
 * still up after the grace period is killed outright.
 */
async function cmdStop() {
  const session = readSession(INSTANCE);
  if (!session) {
    return { stopped: false };
  }
  // The dev server leads the tree; the Electron app is its child.
  const settled = async (ms) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (!treeAlive(session.pid) && !(await isPortLive(session.port))) {
        return true;
      }
      await sleep(200);
    }
    return false;
  };
  endTree(session.pid, { port: session.port });
  if (session.standIn?.pid) {
    try {
      process.kill(session.standIn.pid, "SIGTERM");
    } catch {
      // It saw the instance go and went with it.
    }
  }
  let forced = false;
  if (!(await settled(10_000))) {
    endTree(session.pid, { force: true });
    forced = true;
    await settled(5000);
  }
  rmSync(sessionFile(INSTANCE), { force: true });
  if (!treeAlive(session.pid)) {
    // A build from another volume is a full copy, 250 MB of it.
    rmSync(builtCopyDir(), { force: true, recursive: true });
  }
  const portFree = !(await isPortLive(session.port));
  return {
    port: session.port,
    stopped: true,
    ...(forced && { forced }),
    ...(!portFree && { portStillAnswers: true }),
  };
}

// --- running a sequence ------------------------------------------------

/**
 * Run a script against one held connection.
 *
 * The script default-exports a function taking `(app, args)`. It gets the whole
 * of studio-app.mjs through `app`, and anything that module has no verb for
 * through `app.cdp`, so a sequence is limited by what CDP can do rather than by
 * what this file has been taught to parse.
 *
 * The trace comes back either way. A script that stops at step 7 reports the
 * six that worked and why the seventh did not, which is the whole reason to
 * prefer this over a shell chain: `&&` leaves the caller to work out how far it
 * got from whatever the last command happened to print.
 */
async function cmdRun(file, rawArgs) {
  const inline = flag(argv, "-e");
  let source = inline === undefined ? file : undefined;
  let body = inline;
  const scene =
    source && source !== "-" && !/[/.]/.test(source) ? path.join(SCENES_DIR, `${source}.js`) : undefined;
  if (scene) {
    if (!existsSync(scene)) {
      fail(`No scene named ${JSON.stringify(source)}. Scenes: ${listScenes().join(", ") || "none"}.`);
    }
    body = readFileSync(scene, "utf8");
    source = undefined;
  }
  // Stdin only when asked for by `-`: a pipe that is not a terminal and
  // never closes, as an agent's shell holds, would otherwise be waited on
  // forever by a run that was handed nothing.
  if (body === undefined && source === undefined) {
    fail(
      `Nothing to run. Usage: run -e '<words>', run <scene>, run <file>, or run - with the words on stdin.`,
    );
  }
  if (body === undefined && source === "-") {
    const stdin = await readStdin();
    if (!stdin.trim()) {
      fail(
        `Usage: run -e '<words>', run <scene>, run <file>, or run - with the words on stdin.\n\n` +
          `  run -e 'await tab("New Tab").click(); await composer.send("hi"); return state()'\n\n` +
          "`words` lists the vocabulary.",
      );
    }
    body = stdin;
  }
  if (body === undefined && source !== undefined) {
    const text = readFileSync(source, "utf8");
    if (!/^\s*export\s+default\b/m.test(text)) {
      body = text;
    }
  }

  // Words written as statements (`-e`, a scene, or a file with no default
  // export) run inside a function with every word in scope. A module that
  // default-exports a function is run as before, taking (app, args), with the
  // words on app.words.
  const isWords = body !== undefined;
  if (isWords) {
    source = path.join(tmpdir(), "instrument-studio-drive", `words-${process.pid}.mjs`);
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, wordsModule(body, WORD_NAMES));
  }
  const places = scriptPlaces({
    file: source,
    isWords,
    names: WORD_NAMES,
    text: body ?? readFileSync(source, "utf8"),
  });

  // An empty object rather than undefined, so a script reading args.x without
  // --args gets undefined for the field instead of a TypeError.
  let args = {};
  if (rawArgs !== undefined) {
    try {
      // `@<file>` reads the JSON from a file, for arguments a shell would
      // mangle: backslashes in a Windows path, quotes inside a prompt.
      args = JSON.parse(
        rawArgs.startsWith("@")
          ? readFileSync(rawArgs.slice(1), "utf8")
          : rawArgs,
      );
    } catch (error) {
      fail(`--args is not JSON: ${error.message}`);
    }
  }

  let module;
  try {
    module = await import(pathToFileURL(path.resolve(source)).href);
  } catch (error) {
    if (error instanceof SyntaxError) {
      fail(places.syntaxError() ?? error.message);
    }
    throw error;
  }
  const run = module.default ?? module.run;
  if (typeof run !== "function") {
    fail(
      `${source} must default-export a function taking (app, args). Got ${typeof run}.`,
    );
  }

  // `--purpose` on a run boots the instance first when none is running, so
  // a check is one command from nothing.
  const purpose = flag(argv, "--purpose");
  if (purpose) {
    const existing = readSession(INSTANCE);
    if (!existing || !(await isPortLive(existing.port))) {
      const booted = await cmdBoot(flag(argv, "--port"), {
        fresh: argv.includes("--fresh"),
        keepTabs: argv.includes("--keep-tabs"),
        purpose,
      });
      console.error(`studio-drive: booted ${booted.flags || "the instance"} on port ${booted.port}`);
    }
  }

  // --quiet drops the per-step trace from a run that succeeds, for a script
  // whose own return value already says what happened: each step records the
  // value it returned, and a few RPC reads make that hundreds of kilobytes.
  const quiet = process.argv.includes("--quiet");
  // --slow <rate> slows the window's renderer for the run (see connect).
  const app = await connect({
    allowReload: process.argv.includes("--allow-reload"),
    page: flag(process.argv, "--page"),
    port: flag(process.argv, "--port"),
    slow: flag(process.argv, "--slow"),
    workspace: INSTANCE,
  });
  const { begin, end, happened, words } = createWords(app, {
    allowReload: process.argv.includes("--allow-reload"),
    workspaceDir: FIXTURE_DIR
      ? path.join(fixtureDirs(FIXTURE_DIR).userDataDir, "workspace")
      : undefined,
  });
  await begin();
  app.words = words;
  for (const [name, word] of Object.entries(words)) {
    app[name] ??= word;
  }

  // A step nobody awaited that fails rejects on its own, which would end the
  // process with the error's stack in place of what the run did.
  const unawaited = [];
  let isOver = false;
  process.on("unhandledRejection", (error) => {
    if (!isOver) {
      unawaited.push(error);
    }
  });

  const startedAt = Date.now();
  let failure;
  let value;
  try {
    value = await resolveWithin(run(isWords ? words : app, args));
  } catch (error) {
    failure = error;
  }
  const underWay = app.trace.filter((entry) => entry.ok === undefined);
  if (failure === undefined && underWay.length > 0) {
    console.error(
      `studio-drive: the script ended with ${underWay.map((entry) => JSON.stringify(entry.label)).join(", ")} still going. Await every step.`,
    );
  }
  isOver = true;
  const what = failure !== undefined || unawaited.length > 0 ? await happened() : {};
  await end();
  app.close();

  if (failure === undefined && unawaited.length > 0) {
    failure = unawaited[0];
    const text = failure instanceof Error ? failure.message : String(failure);
    failure = Object.assign(new Error(`A step the script did not await failed: ${text}`), {
      calledFrom: unawaited[0]?.calledFrom,
      stack: unawaited[0]?.stack,
    });
  }
  if (failure === undefined) {
    if (isWords) {
      return { lines: traceLines(app.trace, Date.now() - startedAt), quiet, value };
    }
    return {
      ok: true,
      steps: app.trace.length,
      ...(!quiet && { trace: app.trace }),
      ...(value !== undefined && { value }),
    };
  }
  // Reported as the command's result rather than thrown, so the trace of what
  // did happen survives. The non-zero exit still marks it as a failure.
  process.exitCode = 1;
  const message = `${places.message(failure)}${what.events ? `\nUntil then:\n${what.events}` : ""}`;
  const at = places.of(failure);
  if (isWords) {
    return {
      error: message,
      lines: traceLines(app.trace, Date.now() - startedAt),
      stopped: [what.press, stoppedLine(message, at)].filter(Boolean).join("\n"),
    };
  }
  // Why it stopped goes last, since the trace runs long and output is often
  // read from its end.
  return {
    ok: false,
    steps: app.trace.length,
    // A failure keeps the trace even when quiet, without the values each
    // step returned, which are what makes it long.
    trace: quiet
      ? app.trace.map(({ value: _value, ...entry }) => entry)
      : app.trace,
    error: message,
    stoppedAt: app.trace.at(-1)?.label,
    stopped: [what.press, stoppedLine(message, at)].filter(Boolean).join("\n"),
  };
}

/** A words run's steps, one line each: what it did and how long it took. */
function traceLines(trace, totalMs) {
  return [
    ...trace.map(
      (entry) =>
        entry.ok === undefined
          ? `… ${entry.label}  not finished`
          : `${entry.ok ? "✓" : "✗"} ${entry.label}  ${entry.ms} ms`,
    ),
    `${trace.length} steps in ${(totalMs / 1000).toFixed(1)} s`,
  ];
}

/** Prints a words run: its steps, then what it returned or why it stopped. */
function reportWords({ error, lines, quiet, stopped, value }) {
  if (!quiet) {
    console.log(lines.join("\n"));
  }
  if (error !== undefined) {
    // The reason again after the screen, which runs long: output is often
    // read from its end.
    console.log(`\n${error}\n\n${stopped}`);
    return;
  }
  if (value === undefined) {
    return;
  }
  // Text the words return (state(), an outline) reads as text, not as one
  // JSON line of escapes, also when it is a field of what was returned.
  if (typeof value === "string") {
    console.log(`\n${value}`);
  } else if (value && typeof value === "object" && !Array.isArray(value) && Object.values(value).some((each) => typeof each === "string" && each.includes("\n"))) {
    for (const [key, each] of Object.entries(value)) {
      console.log(typeof each === "string" && each.includes("\n") ? `\n${key}:\n${each}` : `\n${key}: ${JSON.stringify(each, undefined, 2)}`);
    }
  } else {
    console.log(`\n${JSON.stringify(value, undefined, 2)}`);
  }
}

const SCENES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "drive", "scenes");

function listScenes() {
  return existsSync(SCENES_DIR)
    ? readdirSync(SCENES_DIR)
        .filter((name) => name.endsWith(".js"))
        .map((name) => name.slice(0, -3))
    : [];
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      resolve(data);
    });
    if (process.stdin.isTTY) {
      resolve("");
    }
  });
}

// --- plumbing ----------------------------------------------------------

function flag(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

/**
 * The color this instance's Dock dot and dev pill wear. Each purpose has a
 * color of its own, so "hotkeys" comes back the same every time it is booted,
 * unless a live instance from any checkout already wears it; then it takes the
 * next one along that none does. Past six live instances, colors repeat.
 */
function pickColor(purpose, ownFile) {
  const names = Object.keys(DEV_INSTANCE_COLORS);
  const dir = path.dirname(ownFile);
  const taken = new Set(
    readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => path.join(dir, name))
      .filter((file) => file !== ownFile)
      .map((file) => {
        try {
          return JSON.parse(readFileSync(file, "utf8"));
        } catch {
          return undefined;
        }
      })
      .filter((session) => session?.pid && isAlive(session.pid))
      .map((session) => session.color),
  );
  const start =
    createHash("sha256").update(purpose).digest().readUInt16BE(0) %
    names.length;
  for (let step = 0; step < names.length; step++) {
    const name = names[(start + step) % names.length];
    if (!taken.has(name)) {
      return name;
    }
  }
  return names[start];
}

function normalizePurpose(rawPurpose) {
  if (!rawPurpose || rawPurpose.startsWith("--")) {
    fail(
      'Pass --purpose with one or two short words describing this instance, such as --purpose "hotkeys".',
    );
  }
  const purpose = rawPurpose.trim().replaceAll(/\s+/g, " ");
  if (!purpose) {
    fail("--purpose cannot be empty.");
  }
  const label = shortened(purpose, 24);
  if (label !== purpose) {
    console.error(
      `studio-drive: labeling it ${JSON.stringify(label)}: a purpose has at most 24 characters.`,
    );
  }
  return label;
}

function report(result) {
  // A tree is the one result worth more as text than as a field: JSON would
  // render it as one line of `\n`, which is the shape it is here to avoid.
  if (result && typeof result === "object" && "tree" in result) {
    const { tree, ...rest } = result;
    console.log(JSON.stringify(rest, undefined, 2));
    console.log(tree);
    return;
  }
  console.log(JSON.stringify(result, undefined, 2));
}

const [command, ...argv] = process.argv.slice(2);
const positional = argv.filter(
  (a, index) =>
    !a.startsWith("--") &&
    !(index > 0 && argv[index - 1].startsWith("--") && !SWITCHES.has(argv[index - 1])),
);

/** This checkout's instances: their records, and whether each still runs. */
async function cmdStatus() {
  const dir = path.dirname(sessionFile());
  const names = existsSync(dir)
    ? readdirSync(dir).filter(
        (name) => name.startsWith(CHECKOUT_KEY) && name.endsWith(".json"),
      )
    : [];
  const instances = [];
  for (const name of names) {
    let session;
    try {
      session = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
    } catch {
      continue;
    }
    instances.push({
      color: session.color,
      flags: session.flags ?? null,
      port: session.port,
      purpose: session.purpose,
      running: isAlive(session.pid) && (await isPortLive(session.port)),
      startedAt: session.startedAt,
    });
  }
  return { checkout: REPO_ROOT, instances };
}

const USAGE =
  `Commands:\n${Object.entries(COMMANDS)
    .map(([name, takes]) => `  ${`${name} ${takes}`.trim()}`)
    .join("\n")}\n` +
  "Start with `boot --purpose <words>`, then pass the same --workspace, --clean-room, --scenario or --as to every command. " +
  "`status` lists this checkout's instances and the flags that reach each. The studio-chrome-devtools skill (SKILL.md) has the rest.";

try {
  if (
    command === undefined ||
    ["help", "--help", "-h"].includes(command) ||
    argv.includes("--help")
  ) {
    console.log(USAGE);
    process.exit(0);
  }
  if (command === "words") {
    console.log(vocabulary());
    process.exit(0);
  }
  if (command === "routes") {
    const routes = routesOf(REPO_ROOT);
    const wanted = positional[0]?.toLowerCase();
    const found = routes.filter((each) => each.toLowerCase().includes(wanted ?? ""));
    console.log(
      (found.length > 0
        ? found
        : [`No route has ${JSON.stringify(positional[0])} in it. Nearest:`, ...routesNear(positional[0], routes)]
      ).join("\n"),
    );
    process.exit(0);
  }
  if (command === "status") {
    report(await cmdStatus());
    process.exit(0);
  }
  // Checked before anything talks to an instance, so a typo says so rather than
  // reporting that nothing is running.
  const unknownFlags = argv.filter(
    (arg) => /^--[a-z][a-z-]*$/.test(arg) && !FLAGS.has(arg),
  );
  if (unknownFlags.length > 0) {
    fail(
      `Unknown flag${unknownFlags.length === 1 ? "" : "s"} ${unknownFlags.join(", ")}.\n` +
        `Flags: ${[...FLAGS].join(", ")}`,
    );
  }
  // Without its name, one of these is read as absent, and the command goes to
  // the developer's own workspace.
  for (const name of ["--workspace", "--clean-room", "--scenario", "--as"]) {
    const value = flag(process.argv, name);
    if (argv.includes(name) && (!value || value.startsWith("--"))) {
      fail(`${name} needs a name after it, as ${name} my-check.`);
    }
  }
  if (!Object.hasOwn(COMMANDS, command)) {
    fail(
      `Unknown command ${JSON.stringify(command)}.\n${USAGE}`,
    );
  }
  // The record's modified time is when the instance was last driven, which is
  // what the dev supervisor's idle limit reads (apps/studio/scripts/abandoned-run.ts).
  if (command !== "boot" && command !== "stop") {
    try {
      const now = new Date();
      utimesSync(sessionFile(INSTANCE), now, now);
    } catch {
      // No record: an instance this script did not boot.
    }
  }
  // Lifecycle commands manage the instance rather than talk to one.
  switch (command) {
    case "boot": {
      report(
        await cmdBoot(flag(argv, "--port"), {
          account: flag(argv, "--account"),
          built: flag(argv, "--built"),
          features: flag(argv, "--feature"),
          fresh: argv.includes("--fresh"),
          hot: argv.includes("--hot"),
          frozen: argv.includes("--frozen"),
          inspect: flag(argv, "--inspect"),
          inspectHost: flag(argv, "--inspect-host"),
          keepTabs: argv.includes("--keep-tabs"),
          noModel: argv.includes("--no-model"),
          ownPrivacy: argv.includes("--own-privacy"),
          purpose: flag(argv, "--purpose"),
          skipAISetup: argv.includes("--skip-ai-setup"),
          visible: argv.includes("--visible"),
          withSignIns: argv.includes("--with-sign-ins"),
        }),
      );

      break;
    }
    case "port": {
      // The bare number rather than a JSON field: this exists so another script
      // can point itself at this checkout's instance in one substitution, and
      // there is one derivation of that port rather than a copy per tool.
      console.log(
        String(
          await resolvePort({
            port: flag(argv, "--port"),
            workspace: INSTANCE,
          }),
        ),
      );

      break;
    }
    case "run": {
      const result = await cmdRun(
        argv.includes("-e") ? undefined : positional[0],
        flag(argv, "--args"),
      );
      if (result.lines) {
        reportWords(result);
      } else {
        report(result);
      }

      break;
    }
    case "stop": {
      report(await cmdStop());

      break;
    }
    default: {
      report(await runAgainstInstance());
    }
  }
} catch (error) {
  console.error(`studio-drive: ${error.message}`);
  if (!(error instanceof DriveError)) {
    console.error(error.stack);
  }
  process.exitCode = 1;
}

// The command is over once its result is written. Electron on Linux can answer
// the close frame of the connection `boot` holds and leave the connection
// open, and Node's WebSocket waits for the app to end it, so without this the
// process stays up after printing its result.
await Promise.all(
  [process.stdout, process.stderr].map(
    (stream) => new Promise((resolve) => stream.write("", resolve)),
  ),
);
process.exit();

/**
 * Says so when the app has reloaded since the last command ran against it.
 *
 * A write under `src/client` hot-updates the renderer, and one the update
 * cannot be applied to reloads the page outright, so an instance can still be
 * reset by another agent, a commit, or a formatter mid-run. Unreported, that
 * arrives as a click that stopped working or a screenshot of a route nobody
 * left, and the time goes into debugging the app rather than the harness. An
 * instance booted here holds its main process and preload scripts still, so the
 * larger reset -- the app relaunching underneath the run -- is not among the
 * things this has to catch; a `--hot` one is exposed to that too.
 *
 * On stderr, so it cannot be mistaken for the command's own output. Only
 * tracked for an instance this script booted, since the last-seen values live
 * in its session record, and concurrent runs share that record: the report goes
 * to whichever command reads it first.
 *
 * A sequence under `run` does not need this: it holds one connection, so it
 * notices a reload landing between its own steps and stops there.
 */
async function reportReload(app) {
  const session = readSession(INSTANCE);
  if (!session) {
    return;
  }
  // Absent on a packaged build, and mid-reload before the renderer re-attaches
  // it. Neither is worth a message of its own here.
  const load = await evaluate(
    app.cdp,
    "window.__studioDrive?.load?.() ?? null",
  );
  if (!load) {
    return;
  }

  const seen = session.load;
  if (seen && load.id !== seen.id) {
    console.error(
      "studio-drive: the app reloaded since the last command. Whatever was " +
        "navigated to, opened, or typed is gone; a result that disagrees with " +
        "the last one may be reporting that rather than the change.",
    );
  } else if (seen && load.updates > seen.updates) {
    const count = load.updates - seen.updates;
    console.error(
      `studio-drive: ${count} hot update${count === 1 ? "" : "s"} landed since ` +
        "the last command. Component state under them was rebuilt.",
    );
    // An update proves the checkout changed. On a frozen instance only the
    // renderer half of that change is running, and the other half fails as a
    // fix that did not work rather than as code that never loaded: a component
    // edit appears immediately, an edit beside it under `electron-main` or in a
    // package does not, and nothing about the app says which it just showed
    // you.
    if (!session.hot) {
      console.error(
        "studio-drive: this instance froze main and preload at boot, so only " +
          "changes under src/client are live in it. Anything else you have " +
          "edited since it started needs `stop` and `boot` again to load.",
      );
    }
  }

  writeSession(INSTANCE, { ...session, load });
}

async function runAgainstInstance() {
  // A single command reports a reload rather than refusing over it: the caller
  // is standing right there, and the next command re-establishes whatever was
  // lost. `run` takes the stricter default, because a sequence cannot.
  const app = await connect({
    allowReload: true,
    page: flag(argv, "--page"),
    port: flag(argv, "--port"),
    workspace: INSTANCE,
  });
  try {
    await reportReload(app);
    return await dispatch(app);
  } finally {
    app.close();
  }
}

/**
 * Presses a chord as the `press` word does, through the window, which hears
 * the main process's chords (Cmd+T, Cmd+W) and the menu bar's. Only an
 * instance studio-drive started takes one there; any other gets it over CDP,
 * which reaches the page alone.
 */
async function cmdPress(app, chord) {
  const isDriven = await app.rpc("debug.drive.held").then(
    () => true,
    () => false,
  );
  if (!isDriven) {
    return app.press(chord);
  }
  const { begin, end, words } = createWords(app);
  await begin();
  try {
    return await words.press(chord);
  } finally {
    await end();
  }
}

async function dispatch(app) {
  switch (command) {
    case "bash": {
      return cmdBash(
        app,
        flag(argv, "--file")
          ? readFileSync(flag(argv, "--file"), "utf8").trim()
          : positional.join(" "),
      );
    }
    case "click": {
      // Both flags together are the element the selector matches with that
      // name, which tells apart a name the page shows in several places.
      return app.click(
        flag(argv, "--selector")
          ? {
              selector: flag(argv, "--selector"),
              ...(flag(argv, "--text") && { text: flag(argv, "--text") }),
            }
          : (flag(argv, "--text") ?? positional[0]),
        undefined,
        // `--right` goes last: like every flag here it takes the word after
        // it, so `click --right Name` would read Name as its value.
        {
          button: argv.includes("--right") ? "right" : "left",
          count: argv.includes("--double") ? 2 : 1,
        },
      );
    }
    case "eval":
    case "js": {
      return app.eval(positional.join(" "));
    }
    case "goto": {
      return app.goto(positional[0], { newTab: argv.includes("--new-tab") });
    }
    case "modal": {
      return cmdModal(
        app,
        argv.includes("--close") ? "--close" : positional[0],
      );
    }
    case "press": {
      return cmdPress(app, positional[0]);
    }
    case "rpc": {
      return cmdRpc(app, positional[0], positional[1]);
    }
    case "shot": {
      return app.shot(positional[0] ?? flag(argv, "--out"), {
        pad: Number(flag(argv, "--pad", "0")),
        selector: flag(argv, "--selector"),
        text: flag(argv, "--text"),
      });
    }
    case "snapshot": {
      return app.snapshot({
        depth: Number(flag(argv, "--depth", "12")),
        selector: flag(argv, "--selector") ?? positional[0],
      });
    }
    case "state": {
      return app.state();
    }
    case "type": {
      return app.type(positional.join(" "));
    }
    case "wait": {
      return argv.includes("--idle")
        ? app.waitForIdle({
            ...(await resolveTarget(app)),
            settleMs: Number(flag(argv, "--settle", "2000")),
            // A turn is minutes of work, not the seconds a DOM predicate waits.
            timeout: Number(flag(argv, "--timeout", "600000")),
          })
        : app.waitFor(positional.join(" "), {
            timeout: Number(flag(argv, "--timeout", "15000")),
          });
    }
  }
}

async function cmdModal(app, name) {
  if (name === "--close") {
    return app.closeModal();
  }
  // Checked against the openers the renderer actually has, rather than a copy
  // kept here that would go stale the first time one is added. An unchecked
  // name reaches the app as `MODAL_OPENERS[name] is not a function`, which
  // reads like a bug in the app and is not one.
  await waitForDriveHandle(app.cdp);
  const names = await evaluate(app.cdp, "window.__studioDrive.modals()");
  if (name === undefined || !names.includes(name)) {
    fail(
      `${name === undefined ? "Which modal?" : `No modal named ${JSON.stringify(name)}.`}\n` +
        `Names: ${names.join(", ")}\n` +
        `Close the open one with \`modal --close\`.`,
    );
  }
  return app.openModal(name);
}

/**
 * One command in a chat's real sandbox, with stdout and stderr kept apart.
 * `run-bash` in a checkout answers a different question: it builds its own
 * sandbox from that checkout's dependencies, so it cannot see what a packaged
 * build bundles. Reach for this whenever the question is about the app that is
 * running rather than about the shell in the abstract.
 *
 * The session is the task's when `--task` (or the active tab) names one, and
 * otherwise the chat's own, which `chats.byId` reports.
 */
async function cmdBash(app, commandText) {
  if (!commandText) {
    fail(
      `Usage: bash <command> [--chat <chat-id>] [--task <session-id>]\n` +
        `  bash 'ffprobe /nope.mp4 2>/dev/null; echo exit=$?' --chat <chat-id>\n` +
        `Needs Developer Mode on, and a build carrying workspace.debug.runBash.`,
    );
  }
  const { chatId, sessionId: taskSession } =
    (await targetNamed(app)).target ??
    (await chatForBash(app)) ??
    (await resolveTarget(app));
  let sessionId = taskSession;
  if (!sessionId) {
    const chat = await app.rpc("workspace.chats.byId", { id: chatId });
    if (!chat) {
      fail(`No chat ${chatId}.`);
    }
    sessionId = chat.sessionId;
  }
  return app.rpc("workspace.debug.runBash", {
    chatId,
    command: commandText,
    sessionId,
  });
}

/**
 * The chat a command runs in when none is named or up: on an instance with a
 * workspace of its own, its newest chat, or one made for this when it has
 * none. On the developer's own workspace a chat has to be named.
 */
async function chatForBash(app) {
  if (!BASE_INSTANCE) {
    return undefined;
  }
  const { rows = [] } = await app.rpc("workspace.chats.live.rows");
  const newest = rows.at(-1)?.id;
  const chatId =
    newest ??
    (
      await app.rpc("workspace.chats.ensure", {
        firstWords: "Commands from studio-drive",
        sessionId: `ses_${ulid()}`,
      })
    ).id;
  console.error(
    `studio-drive: running in ${newest ? "the newest chat" : "a chat made for this"}, ${chatId}; --chat <id> picks another.`,
  );
  return { chatId };
}

/** A new id in the form the app's own take: 48 bits of time, then 80 random ones. */
function ulid() {
  const digits = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = Date.now();
  let id = "";
  for (let at = 0; at < 10; at++) {
    id = digits[time % 32] + id;
    time = Math.floor(time / 32);
  }
  return id + [...randomBytes(16)].map((byte) => digits[byte % 32]).join("");
}

async function cmdRpc(app, route, rawInput) {
  if (!route) {
    fail(
      `Usage: rpc <route> [json]\n` +
        `  rpc workspace.chats.byId '{"id":"<chat-id>"}'\n` +
        `  rpc workspace.chats.tasks '{"id":"<chat-id>"}'`,
    );
  }

  let input;
  if (rawInput !== undefined) {
    try {
      input = JSON.parse(rawInput);
    } catch (error) {
      fail(
        `Input is not JSON: ${error.message}\n` +
          `Quote it as one shell argument: rpc ${route} '{"id":"..."}'`,
      );
    }
  }

  return app.rpc(route, input);
}

/**
 * The chat named by `--chat`, and the task in it by `--task` (its session),
 * or else what the active tab is showing: a chat at `/chats/<id>`, a task at
 * `/tasks/<session>?chat=<id>`. With neither, `why` says so.
 */
async function targetNamed(app) {
  const chatId = flag(argv, "--chat");
  const sessionId = flag(argv, "--task");
  if (chatId) {
    return { target: { chatId, ...(sessionId ? { sessionId } : {}) } };
  }
  // Reading the active tab needs the dev-only handle, though the commands
  // themselves do not. Say so here rather than spending the handle's timeout
  // to report a missing dev build, which is not what a packaged build is
  // missing.
  if (!(await evaluate(app.cdp, "Boolean(window.__studioDrive)"))) {
    return {
      why:
        "Pass --chat. Taking the chat from the active tab needs the dev-only handle, " +
        "which a packaged build omits; the command itself does not.",
    };
  }
  const { path: routePath } = await evaluate(
    app.cdp,
    "window.__studioDrive.state()",
  );
  // A web page's own address is not one of the app's.
  const url = new URL(routePath?.startsWith("/") ? routePath : "/", "app://studio");
  const chat = /^\/chats\/([^/]+)$/.exec(url.pathname);
  if (chat) {
    return { target: { chatId: decodeURIComponent(chat[1]) } };
  }
  const task = /^\/tasks\/([^/]+)$/.exec(url.pathname);
  const taskChat = url.searchParams.get("chat");
  if (task && taskChat) {
    return {
      target: { chatId: taskChat, sessionId: decodeURIComponent(task[1]) },
    };
  }
  return {
    why: `No --chat, and the active tab is not a chat or a task (path: ${routePath ?? "none"}).`,
  };
}

/** {@link targetNamed}'s chat, for a command that has to be told which. */
async function resolveTarget(app) {
  const { target, why } = await targetNamed(app);
  return target ?? fail(why);
}
