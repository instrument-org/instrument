// Puts a commit of this repo on another Mac over SSH and opens Studio there,
// for the person at that Mac to try.
//
//   node scripts/studio-remote.ts start [<ref>] --host <ssh-host> [--workspace <fixture>] [--with-sign-ins] [--hidden]
//   node scripts/studio-remote.ts status --host <ssh-host>
//   node scripts/studio-remote.ts stop   --host <ssh-host>
//   node scripts/studio-remote.ts remove --host <ssh-host>
//
// `--host` defaults to $STUDIO_REMOTE_HOST, and `<ref>` to HEAD.
//
// The other Mac gets one checkout of its own, `~/.studio-remote/checkout`,
// which every `start` moves to the commit asked for. It never touches another
// checkout, the installed app or a person's workspace there. Commits come from
// GitHub where it has them, and the rest go over as a git pack, so nothing has
// to be pushed. `scripts/prepare.ts` readies the checkout and its own
// `studio-drive` boots, lists and stops Studio, on a seeded workspace.
//
// The other Mac needs its owner logged in, Remote Login on, the Command Line
// Tools, pnpm, and node 22.18 or later.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const REPO_URL = "https://github.com/instrument-org/instrument.git";
const REMOTE_CHECKOUT = ".studio-remote/checkout";
const PURPOSE = "try";
/** What studio-drive wants free to boot, and room for a first install. */
const FREE_GB = 20;

const USAGE =
  "Usage: scripts/studio-remote start [<ref>] | status | stop | remove, each with --host <ssh-host> (or $STUDIO_REMOTE_HOST).\n" +
  "start also takes --workspace <fixture> (documents), --with-sign-ins (that Mac's own development sign-ins) and --hidden (off screen, for a check).";

const SSH_OPTIONS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=5",
  "-o",
  "ServerAliveInterval=10",
];
/** `ConnectTimeout` counts per address, and a name can have several. */
const REACH_TIMEOUT_MS = 8000;

function fail(message: string): never {
  console.error(`studio-remote: ${message}`);
  process.exit(1);
}

function git(...args: string[]) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function checkReachable(host: string) {
  const { signal, status, stderr } = spawnSync(
    "ssh",
    [...SSH_OPTIONS, host, "true"],
    { encoding: "utf8", timeout: REACH_TIMEOUT_MS },
  );
  if (signal || /timed out|no route|host is down/i.test(stderr)) {
    fail(`${host} is not answering. It is probably asleep, off, or away.`);
  }
  if (status !== 0) {
    fail(`ssh to ${host} failed.\n${stderr.trim()}`);
  }
}

/**
 * Runs a bash script on the host. It goes over stdin, since the login shell
 * there may not be bash, and in one block bash reads whole before it starts,
 * so no command in it can swallow the lines after it. `caffeinate` keeps a
 * laptop from sleeping halfway.
 */
function runRemote(host: string, script: string, stdout: "inherit" | "pipe") {
  const result = spawnSync(
    "ssh",
    [...SSH_OPTIONS, host, "caffeinate", "-i", "bash", "-s"],
    {
      encoding: "utf8",
      input: `{\nset -euo pipefail\n${SETUP}\n${script}\nexit 0\n} </dev/null\n`,
      stdio: ["pipe", stdout, "inherit"],
    },
  );
  if (result.status !== 0) {
    if (result.status === 255) {
      console.error(
        `studio-remote: the connection to ${host} was lost. It may have gone to sleep. Run this again once it is awake.`,
      );
    }
    process.exit(1);
  }
  return result.stdout;
}

const SETUP = String.raw`
say() { echo "[$(hostname -s)] $*"; }
die() { echo "studio-remote: $*" >&2; exit 1; }
home=$HOME/.studio-remote
copy=$HOME/${REMOTE_CHECKOUT}
# Where studio-drive keeps its records, the same folder for every login.
export TMPDIR=$(getconf DARWIN_USER_TEMP_DIR)
hold() {
  mkdir -p "$home"
  shlock -f "$home/lock" -p $$ || die "another studio-remote is working on this Mac. Try again when it is done."
  trap 'rm -f "$home/lock"' EXIT
}
# ssh starts with the system's PATH only, so node and pnpm are looked for where
# the login shell has them, then where fnm, pnpm and Homebrew put them. The
# node this repo pins comes with its dependencies and goes first once it is
# there, so the Mac's own only has to run prepare.ts.
find_node() {
  PATH="$("$SHELL" -lc env 2>/dev/null | sed -n 's/^PATH=//p' | tail -1):$HOME/Library/pnpm/bin:$HOME/Library/pnpm:/opt/homebrew/bin:/usr/local/bin:$PATH"
  if ! command -v node >/dev/null && command -v fnm >/dev/null; then eval "$(fnm env --shell bash)"; fi
  PATH="$copy/node_modules/.bin:$PATH"
  cd "$copy"
  [ "$(node -p 'Boolean(process.features.typescript)' 2>/dev/null)" = true ] ||
    die "this Mac needs a node that runs TypeScript, 22.18 or later (found $(command -v node || echo none))."
  command -v pnpm >/dev/null || die "this Mac needs pnpm."
}
stop_studio() {
  # Nothing has booted from a checkout with no dependencies.
  [ -d "$copy/node_modules" ] || return 0
  find_node
  local listed flags
  listed=$(scripts/studio-drive status | node -p 'JSON.parse(fs.readFileSync(0, "utf8")).instances.map((i) => i.flags + "\n").join("")')
  while read -r flags; do
    [ -n "$flags" ] || continue
    scripts/studio-drive stop $flags >/dev/null </dev/null
    say "stopped Studio"
  done <<<"$listed"
}
`;

/** Prints `have <sha>` for each commit the host's checkout can build on. */
function prepareCheckoutScript(sha: string) {
  return String.raw`
hold
[ "$(stat -f %Su /dev/console)" = "$(id -un)" ] || die "$(id -un) is not logged in at this Mac's screen, so no window can open."
xcode-select -p >/dev/null 2>&1 || die "this Mac needs the Command Line Tools (xcode-select --install)."
free=$(df -g "$HOME" | awk 'NR == 2 { print $4 }')
[ "$free" -ge ${FREE_GB} ] || die "only $free GB is free on this Mac, under the ${FREE_GB} GB this needs."
[ -d "$copy/.git" ] || git init -q "$copy"
cd "$copy"
if ! git cat-file -e ${sha}^{commit} 2>/dev/null; then
  # prepare.ts brings the submodules to their pins after the checkout.
  git fetch -q --no-tags --no-recurse-submodules ${REPO_URL} +main:refs/remotes/origin/main ||
    echo "Fetching main from GitHub failed, so the missing commits come over ssh." >&2
fi
for name in HEAD refs/remotes/origin/main ${sha}; do
  if have=$(git rev-parse -q --verify "$name^{commit}"); then echo "have $have"; fi
done
`;
}

/** Sends the commits the host has no copy of, as one pack. */
function sendCommits(host: string, sha: string, have: string[]) {
  const pack = spawnSync(
    "git",
    ["-C", root, "pack-objects", "--revs", "--thin", "--stdout", "-q"],
    {
      input: [sha, ...have.map((commit) => `^${commit}`), ""].join("\n"),
      maxBuffer: 2 ** 30,
    },
  );
  if (pack.status !== 0) {
    fail(`git could not pack ${sha}.\n${pack.stderr.toString()}`);
  }
  const received = spawnSync(
    "ssh",
    [
      ...SSH_OPTIONS,
      host,
      `git -C ${REMOTE_CHECKOUT} index-pack --stdin --fix-thin`,
    ],
    { input: pack.stdout, stdio: ["pipe", "ignore", "inherit"] },
  );
  if (received.status !== 0) {
    fail(`sending the commits to ${host} failed.`);
  }
}

function bootScript(sha: string, bootFlags: string[], hidden: boolean) {
  return String.raw`
hold
stop_studio
cd "$copy"
git -c advice.detachedHead=false checkout -q -f --detach ${sha}
find_node
[ -d node_modules ] || say "installing dependencies, a few minutes the first time"
pnpm_config_confirm_modules_purge=false node scripts/prepare.ts
say "starting Studio"
booted=$(scripts/studio-drive boot --purpose ${PURPOSE} ${bootFlags.join(" ")})
pid=$(node -p 'JSON.parse(process.argv[1]).pid' "$booted")
${
  hidden
    ? `say "Studio is running off screen at $(git log -1 --format='%h %s')"`
    : String.raw`
# What macOS has on this screen, by the processes this boot started.
on_screen() {
  osascript -l JavaScript - $(pgrep -g "$pid") <<'JXA'
ObjC.import("CoreGraphics");
function run(pids) {
  const listed = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0);
  return ObjC.deepUnwrap(ObjC.castRefToObject(listed)).some(
    (it) => pids.includes(String(it.kCGWindowOwnerPID)) && it.kCGWindowLayer === 0 && it.kCGWindowBounds.Width > 200,
  );
}
JXA
}
shown=false
for _ in 1 2 3 4 5 6 7 8 9 10; do
  shown=$(on_screen)
  [ "$shown" = true ] && break
  sleep 1
done
[ "$shown" = true ] || die "Studio started, but its window is not on this Mac's screen. Look for Instrument ${PURPOSE} in the Dock."
say "Studio is open as Instrument ${PURPOSE}, at $(git log -1 --format='%h %s'). It quits by itself after 3 hours."`
}
`;
}

const STATUS_SCRIPT = String.raw`
[ -d "$copy/.git" ] || { say "no copy here"; exit 0; }
cd "$copy"
say "copy at $(git log -1 --format='%h %s' 2>/dev/null || echo 'no commit yet')"
[ -d node_modules ] || { say "Studio has not run"; exit 0; }
find_node
scripts/studio-drive status | node -e '
  const { instances } = JSON.parse(fs.readFileSync(0, "utf8"));
  if (instances.length === 0) console.log("Studio is not running");
  for (const it of instances) console.log(it.running ? "Studio is running" : "Studio is not answering", "since", it.startedAt, it.flags);
'
`;

const STOP_SCRIPT = String.raw`
[ -d "$home" ] || { say "no copy here"; exit 0; }
hold
stop_studio
say "Studio is not running"
`;

const REMOVE_SCRIPT = String.raw`
[ -d "$home" ] || { say "no copy here"; exit 0; }
hold
stop_studio
if [ -d "$copy" ]; then
  # studio-drive's seeded workspaces and logs, named by a hash of the
  # checkout's path (CHECKOUT_KEY in studio-app.mjs).
  key=$(cd "$copy" && printf %s "$(pwd -P)" | shasum -a 256 | cut -c1-16)
  cd "$HOME"
  rm -rf "$HOME/Library/Caches/instrument-studio-drive/$key" "$TMPDIR/instrument-studio-drive/$key"*
fi
rm -rf "$home"
# The preferences macOS keeps for the copy's Electron (devBundleId in dev-supervisor.ts).
defaults delete com.github.Electron.checkout.instrument-${PURPOSE} >/dev/null 2>&1 || true
say "removed the copy and its workspaces"
`;

function start(
  host: string,
  ref: string,
  options: { hidden: boolean; withSignIns: boolean; workspace: string },
) {
  const resolved = git("rev-parse", "-q", "--verify", `${ref}^{commit}`);
  const sha = resolved.stdout.trim();
  if (resolved.status !== 0) {
    fail(`${ref} is not a commit in this checkout.`);
  }
  console.log(
    `Sending ${git("log", "-1", "--format=%h %s", sha).stdout.trim()}`,
  );
  if (git("status", "--porcelain").stdout.trim()) {
    console.log(
      "This checkout has uncommitted changes. They are not included.",
    );
  }
  const commits = runRemote(host, prepareCheckoutScript(sha), "pipe")
    .split("\n")
    .filter((line) => line.startsWith("have "))
    .map((line) => line.slice("have ".length));
  if (!commits.includes(sha)) {
    // One this checkout has not fetched cannot be packed against.
    const known = commits.filter(
      (commit) => git("cat-file", "-e", `${commit}^{commit}`).status === 0,
    );
    sendCommits(host, sha, known);
  }
  const bootFlags = [
    "--workspace",
    options.workspace,
    ...(options.withSignIns ? ["--with-sign-ins"] : []),
    ...(options.hidden ? [] : ["--visible"]),
  ];
  runRemote(host, bootScript(sha, bootFlags, options.hidden), "inherit");
}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: "boolean" },
        hidden: { default: false, type: "boolean" },
        host: { default: process.env.STUDIO_REMOTE_HOST ?? "", type: "string" },
        "with-sign-ins": { default: false, type: "boolean" },
        workspace: { default: "documents", type: "string" },
      },
    });
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : ""}\n${USAGE}`);
  }
}

const { positionals, values } = parse();
const [command = "", ref = "HEAD", ...extra] = positionals;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (
  !["remove", "start", "status", "stop"].includes(command) ||
  extra.length > 0 ||
  (command !== "start" && positionals.length > 1)
) {
  fail(USAGE);
}
const { host, workspace } = values;
if (!/^[\w.@][\w.@-]*$/.test(host)) {
  fail(`Pass --host <ssh-host>, or set STUDIO_REMOTE_HOST.`);
}
if (!/^[\w-]+$/.test(workspace)) {
  fail(`${workspace} is not a fixture's name.`);
}
checkReachable(host);
switch (command) {
  case "start": {
    start(host, ref, {
      hidden: values.hidden,
      withSignIns: values["with-sign-ins"],
      workspace,
    });
    break;
  }
  case "status": {
    runRemote(host, STATUS_SCRIPT, "inherit");
    break;
  }
  case "stop": {
    runRemote(host, STOP_SCRIPT, "inherit");
    break;
  }
  case "remove": {
    runRemote(host, REMOVE_SCRIPT, "inherit");
    break;
  }
}
