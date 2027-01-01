// Installs, starts, stops and tunnels to Instrument preview builds, or a
// published release, on a macOS test host over SSH, and resets that host when
// it is a UTM virtual machine.
//
//   node mac-studio-host.mjs up     --host <ssh-host> --base <utm-vm> --vm <utm-vm> (--app <path> | --run <run-id> | --version <version>) [--dir <folder>] [--purpose <words>] [--concurrent]
//   node mac-studio-host.mjs install-app     --host <ssh-host> --app <path>
//   node mac-studio-host.mjs install-preview --host <ssh-host> --run <run-id>
//   node mac-studio-host.mjs install-release --host <ssh-host> --version <version>
//   node mac-studio-host.mjs start  --host <ssh-host> [--name <preview-name> | --release]
//   node mac-studio-host.mjs stop   --host <ssh-host>
//   node mac-studio-host.mjs tunnel --host <ssh-host> [--local-port <port>]
//   node mac-studio-host.mjs status --host <ssh-host>
//   node mac-studio-host.mjs reset-vm --base <utm-vm> --vm <utm-vm> --host <ssh-host> [--dir <folder>] [--purpose <words>] [--concurrent]
//   node mac-studio-host.mjs release --host <ssh-host> [--keep-running]
//
// up is reset-vm, one of the installs, start and a tunnel, and returns with
// the app answering on a port of this computer. The tunnel lasts until
// `release`, the next `up` or the VM's end.
//
// status says who holds the host and which VMs run on this computer, and, when
// the host answers, which builds it has.
//
// Every command but status takes the host for the agent session running it
// (the `claude` process it runs under) in a lock file on this computer,
// `~/.instrument-test-hosts/<host>.json`, and refuses while another live
// session holds it. The lock lapses when its session ends or after
// LOCK_IDLE_MS without a command. `release` shuts down the VMs the session
// started with reset-vm, unless given --keep-running, and gives the lock up.
//
// reset-vm starts one VM at a time on this computer: while any other VM runs,
// whoever started it, it waits up to VM_WAIT_MS. `--concurrent` starts one
// beside the others.
//
// `--dir` defaults to $INSTRUMENT_VM_DIR, this computer's folder of base VMs.
//
// A preview carries its own bundle id, so macOS keeps its privacy answers
// apart from the installed app's and every build is a first launch. It is
// started with `open`, so the app is its own responsible process and its
// privacy prompts name it rather than the shell that started it.
//
// A release is the DMG a person downloads, installed as /Applications/Instrument.app
// with the quarantine a browser download carries, so its first launch meets
// Gatekeeper as a person's does.

import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

// How long a downloaded preview stays in the local cache.
const PREVIEW_CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const CDP_PORT = 48183;
/** How long a lock on a host lasts after the last command that touched it. */
const LOCK_IDLE_MS = 2 * 60 * 60 * 1000;
/** How long a utmctl call may take before UTM counts as not answering. */
const UTM_TIMEOUT_MS = 20_000;
/** How long reset-vm waits for the other VMs on this computer to stop. */
const VM_WAIT_MS = Number(process.env.VM_WAIT_SECONDS ?? 30 * 60) * 1000;
/**
 * Listened on, here only, from finding no other VM running until this one has
 * started, so two resets can't both find none. It frees itself when the
 * process ends, however it ends.
 */
const VM_START_PORT = 47183;
const PREVIEW_ARCHIVE_PATTERN =
  /^Instrument Preview \(([\da-z-]+)\)-.*-arm64-mac\.zip$/u;
const NAME_PATTERN = /^[\da-z-]+$/u;
/** The app folders start and stop look for: a preview, by its name, or the release. */
const APP_PATTERN = /^Instrument(?: Preview \(([\da-z-]+)\))?\.app$/u;
const RELEASE_APP = "/Applications/Instrument.app";
const RELEASE_FEED = "https://releases.instrument.work/mac";
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[\da-z.]+)?$/u;
const HOST_PATTERN = /^[\w.-]+$/u;
const VM_PATTERN = /^[\w .-]+$/u;

class CliError extends Error {}

const argv = process.argv.slice(2);

function fail(message) {
  throw new CliError(message);
}

function takeSwitch(name) {
  const index = argv.indexOf(name);
  if (index === -1) return false;
  argv.splice(index, 1);
  return true;
}

function takeFlag(name, fallback) {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) fail(`Missing value for ${name}.`);
  argv.splice(index, 2);
  return value;
}

/** Prints this file's header comment, which lists the commands. */
function printHelp() {
  const [header] = /^\/\/.*(?:\n\/\/.*)*/mu.exec(
    readFileSync(import.meta.filename, "utf8"),
  );
  console.log(header.replaceAll(/^\/\/ ?/gmu, ""));
}

async function main() {
  if (
    argv.length === 0 ||
    argv[0] === "help" ||
    argv.some((arg) => arg === "--help" || arg === "-h")
  ) {
    return printHelp();
  }
  const command = argv.shift();
  const host = takeFlag("--host");
  if (!host || !HOST_PATTERN.test(host)) fail("Pass --host <ssh-host>.");
  if (command === "release")
    return report(await releaseHost(host, takeSwitch("--keep-running")));
  if (command !== "status") holdHost(host, takeFlag("--purpose", command));
  switch (command) {
    case "up": {
      const install = takeInstall(host);
      return report(await up(host, install, takeReset()));
    }
    case "install-app":
      return report(installApp(host, takeApp()));
    case "install-preview":
      return report(installPreview(host, takeRun()));
    case "install-release":
      return report(runJson(host, installReleaseScript(takeVersion())));
    case "start": {
      const release = takeSwitch("--release");
      const name = takeFlag("--name", "");
      if (name && !NAME_PATTERN.test(name)) fail(`Invalid name ${name}.`);
      if (name && release) fail("Pass --name or --release, not both.");
      return report(
        runJson(
          host,
          startScript(
            release ? "" : name,
            Number(takeFlag("--timeout", "60")),
            release,
          ),
        ),
      );
    }
    case "stop":
      return report(runJson(host, stopScript()));
    case "status":
      return report(hostStatus(host));
    case "tunnel":
      return tunnel(host, takeFlag("--local-port"));
    case "reset-vm": {
      const { base, concurrent, dir, vm } = takeReset();
      return report(await resetVm(host, base, vm, dir, concurrent));
    }
    default:
      fail(
        `Unknown command ${JSON.stringify(command)}. Use up, install-app, install-preview, install-release, start, stop, status, tunnel, reset-vm, or release.`,
      );
  }
}

function takeApp() {
  const app = takeFlag("--app")?.replace(/\/+$/u, "");
  if (!app || !existsSync(path.join(app, "Contents/Info.plist")))
    fail("Pass --app <the built .app folder>, as in apps/studio/dist/mac-arm64.");
  if (!APP_PATTERN.test(path.basename(app)))
    fail(`${path.basename(app)} is neither Instrument.app nor a preview, which is all \`start\` and \`stop\` look for. Build it with INSTRUMENT_PREVIEW_NAME set.`);
  return path.resolve(app);
}

function takeRun() {
  const run = takeFlag("--run");
  if (!run || !/^\d+$/u.test(run)) fail("Pass --run <preview run id>.");
  return run;
}

function takeVersion() {
  const version = takeFlag("--version");
  if (!version || !VERSION_PATTERN.test(version))
    fail("Pass --version <released version>, such as 3.1.0.");
  return version;
}

/** What `up` installs, checked before it replaces the VM. */
function takeInstall(host) {
  const named = ["--app", "--run", "--version"].filter((flag) => argv.includes(flag));
  if (named.length !== 1) fail("Pass one of --app <path>, --run <run-id> or --version <version>.");
  if (named[0] === "--app") {
    const app = takeApp();
    return () => installApp(host, app);
  }
  if (named[0] === "--run") {
    const run = takeRun();
    return () => installPreview(host, run);
  }
  const version = takeVersion();
  return () => runJson(host, installReleaseScript(version));
}

function takeReset() {
  const base = takeFlag("--base");
  const vm = takeFlag("--vm");
  if (!base || !vm || !VM_PATTERN.test(base) || !VM_PATTERN.test(vm)) {
    fail("Pass --base <clean UTM VM> --vm <UTM VM to replace>.");
  }
  const dir = takeFlag("--dir", process.env.INSTRUMENT_VM_DIR || undefined);
  return { base, concurrent: takeSwitch("--concurrent"), dir, vm };
}

/** From a clean VM to the app answering on a port here, with the seconds each part took. */
async function up(host, install, { base, concurrent, dir, vm }) {
  const seconds = {};
  const timed = async (name, step) => {
    const startedAt = Date.now();
    const result = await step();
    seconds[name] = Math.round((Date.now() - startedAt) / 100) / 10;
    return result;
  };
  closeTunnel(host);
  const { waitedMs } = await timed("reset", () =>
    resetVm(host, base, vm, dir, concurrent),
  );
  seconds.wait = Math.round(waitedMs / 100) / 10;
  seconds.reset = Math.round((seconds.reset - seconds.wait) * 10) / 10;
  const installed = await timed("install", install);
  const [, name] = APP_PATTERN.exec(path.basename(installed.app));
  await timed("start", () => runJson(host, startScript(name ?? "", 60, name === undefined)));
  const port = await timed("tunnel", () => openTunnel(host));
  return { ...installed, host, port, seconds, vm };
}

function report(value) {
  console.log(JSON.stringify(value, undefined, 2));
}

/**
 * Ends a remote script before its first command when it is running on this
 * computer, as it is for a host name that leads back here or a test's stand-in
 * `ssh`: the scripts stop, start and replace the Instrument a person has open.
 */
function refuseThisComputer() {
  const boot = spawnSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], {
    encoding: "utf8",
  }).stdout?.trim();
  return boot
    ? `if [ "$(/usr/sbin/sysctl -n kern.bootsessionuuid 2>/dev/null)" = "${boot}" ]; then echo "This host is the computer you are on, not a test host: nothing was run." >&2; exit 1; fi\n`
    : "";
}

/** A bash script sent on stdin, so nothing in it has to survive quoting. */
function runRemote(host, script) {
  const result = spawnSync("ssh", ["-o", "BatchMode=yes", host, "bash", "-s"], {
    encoding: "utf8",
    input: refuseThisComputer() + script,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    fail(
      `Remote command failed (${result.status}).\n${`${result.stdout}\n${result.stderr}`.trim()}`,
    );
  }
  return result.stdout.trim();
}

function runJson(host, script) {
  const output = runRemote(host, script);
  try {
    return JSON.parse(output.split("\n").at(-1));
  } catch {
    fail(`Remote command did not end with JSON:\n${output}`);
  }
}

const APP_FUNCTIONS = String.raw`
preview_app() {
  # The named preview, or the most recently installed.
  if [ -n "$1" ]; then
    app="/Applications/Instrument Preview ($1).app"
  else
    app=$(ls -dt /Applications/Instrument\ Preview\ \(*\).app 2>/dev/null | head -1)
  fi
  [ -n "$app" ] && [ -d "$app" ] || { echo "No preview is installed $1. Run install-preview first." >&2; exit 1; }
  printf '%s' "$app"
}
# Processes whose command line starts with a prefix, matched as plain text:
# an app's name holds parentheses, which a pgrep pattern would read as a group.
pids_with_prefix() {
  ps -axo pid=,args= | awk -v prefix="$1" '{ pid = $1; sub(/^[ ]*[0-9]+[ ]+/, ""); if (index($0, prefix) == 1) print pid }'
}
main_pids() {
  # Processes running the app's own executable: the main process. Helpers
  # live under Contents/Frameworks and are left to exit with it.
  pids_with_prefix "$1/Contents/MacOS/"
}
# A JSON string, in plain shell: /usr/bin/python3 on a Mac without Apple's
# developer tools raises a dialog offering to install them.
json_escape() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"; }
`;

function installPreview(host, run) {
  const listing = spawnSync(
    "gh",
    [
      "api",
      `repos/instrument-org/instrument/actions/runs/${run}/artifacts`,
      "--jq",
      ".artifacts[] | [.id, .name, .expired] | @tsv",
    ],
    { encoding: "utf8" },
  );
  if (listing.status !== 0)
    fail(`gh could not list run ${run}'s artifacts.\n${listing.stderr}`);
  const artifact = listing.stdout
    .trim()
    .split("\n")
    .map((line) => line.split("\t"))
    .find(([, name]) => PREVIEW_ARCHIVE_PATTERN.test(name ?? ""));
  if (!artifact)
    fail(
      `Run ${run} has no macOS preview. Was it built with -f os=mac or all, and has that leg finished?`,
    );
  const [id, artifactName, expired] = artifact;
  if (expired === "true") fail(`Run ${run}'s macOS preview has expired.`);
  const [, name] = PREVIEW_ARCHIVE_PATTERN.exec(artifactName);
  const cacheDir = path.join(tmpdir(), "instrument-previews");
  mkdirSync(cacheDir, { recursive: true });
  // Each preview is hundreds of megabytes and nothing else empties this
  // folder, so downloads from past days go before a new one lands.
  for (const file of readdirSync(cacheDir)) {
    const cached = path.join(cacheDir, file);
    const modified = statSync(cached, { throwIfNoEntry: false })?.mtimeMs;
    if (modified && Date.now() - modified > PREVIEW_CACHE_MAX_AGE_MS) {
      rmSync(cached, { force: true });
    }
  }
  const local = path.join(cacheDir, `${id}.zip`);
  if (!existsSync(local)) {
    // The artifact is the zip itself; gh run download would unzip it and drop
    // the symlinks a framework's signature depends on.
    const download = spawnSync(
      "sh",
      [
        "-c",
        `gh api "repos/instrument-org/instrument/actions/artifacts/${id}/zip" > "${local}.part" && mv "${local}.part" "${local}"`,
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    if (download.status !== 0) fail(`Downloading artifact ${id} failed.`);
  }
  const remote = `/tmp/instrument-preview-${name}.zip`;
  const copy = spawnSync("scp", ["-q", local, `${host}:${remote}`], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (copy.status !== 0) fail(`Copying the preview to ${host} failed.`);
  return runJson(
    host,
    `set -e
${APP_FUNCTIONS}
app="/Applications/Instrument Preview (${name}).app"
rm -rf "$app"
# ditto keeps the bundle's symlinks and signature intact, as Finder would.
ditto -x -k "${remote}" /Applications/
rm -f "${remote}"
signature=$(codesign --verify --deep --strict "$app" 2>&1 && echo valid || echo invalid)
notarized=$(spctl --assess --type execute "$app" 2>&1 && echo accepted || echo rejected)
bundle=$(defaults read "$app/Contents/Info" CFBundleIdentifier)
version=$(defaults read "$app/Contents/Info" CFBundleShortVersionString)
printf '{"app":%s,"bundleId":"%s","name":"${name}","run":"${run}","signature":"%s","gatekeeper":"%s","version":"%s"}\n' "$(json_escape "$app")" "$bundle" "$signature" "$notarized" "$version"`,
  );
}

/** Copies an app built on this computer into /Applications, replacing one of its name. */
function installApp(host, app) {
  const name = path.basename(app);
  // Refuses a host that is this computer before the copy replaces anything.
  runRemote(host, "true");
  const copy = spawnSync(
    "bash",
    [
      "-c",
      'set -o pipefail; tar -C "$1" -cf - "$2" | ssh -o BatchMode=yes "$3" "$4"',
      "bash",
      path.dirname(app),
      name,
      host,
      `rm -rf "/Applications/${name}" && tar -C /Applications -xf -`,
    ],
    {
      // Without it tar adds a ._ file beside each one, which breaks the signature.
      env: { ...process.env, COPYFILE_DISABLE: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  if (copy.status !== 0) fail(`Copying ${name} to ${host} failed.`);
  return runJson(
    host,
    `set -e
${APP_FUNCTIONS}
app="/Applications/${name}"
signature=$(codesign --verify --deep --strict "$app" 2>&1 && echo valid || echo invalid)
bundle=$(defaults read "$app/Contents/Info" CFBundleIdentifier)
version=$(defaults read "$app/Contents/Info" CFBundleShortVersionString)
printf '{"app":%s,"bundleId":"%s","signature":%s,"version":"%s"}\n' "$(json_escape "$app")" "$bundle" "$(json_escape "$(printf %s "$signature" | tail -1)")" "$version"`,
  );
}

/**
 * Downloads the release's DMG on the host into Downloads, marks it quarantined
 * as Safari would, and copies the app out of it into /Applications as a drag
 * in Finder does. curl sets no quarantine, and without it Gatekeeper never
 * looks at the app on its first launch. A Finder copy also sets the 0x100
 * quarantine flag (seen as 0083 becoming 0183); without it macOS runs the app
 * translocated from a random read-only path, which a drag never does.
 */
function installReleaseScript(version) {
  const dmg = `Instrument-mac-${version}-arm64.dmg`;
  return `set -e
${APP_FUNCTIONS}
app="${RELEASE_APP}"
dmg="$HOME/Downloads/${dmg}"
if [ -n "$(main_pids "$app")" ]; then echo "Instrument is running. Stop it first." >&2; exit 1; fi
curl -sfL --retry 3 -o "$dmg.part" "${RELEASE_FEED}/${dmg}" || { echo "Downloading ${RELEASE_FEED}/${dmg} failed." >&2; exit 1; }
mv "$dmg.part" "$dmg"
xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$dmg"
mount=$(mktemp -d /tmp/instrument-dmg.XXXXXX)
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null
rm -rf "$app"
ditto "$mount/Instrument.app" "$app"
hdiutil detach "$mount" >/dev/null
rmdir "$mount" 2>/dev/null || true
quarantine=$(xattr -p com.apple.quarantine "$app" 2>/dev/null || xattr -p com.apple.quarantine "$dmg")
flags=$(printf '%04x' $((0x\${quarantine%%;*} | 0x100)))
quarantine="$flags;\${quarantine#*;}"
xattr -w com.apple.quarantine "$quarantine" "$app"
signature=$(codesign --verify --deep --strict "$app" 2>&1 && echo valid || echo invalid)
gatekeeper=$(spctl --assess --type execute "$app" 2>&1 && echo accepted || echo rejected)
# stapler is in the command-line tools, which a test base may lack, and calling
# its stub raises a dialog offering to install them. The ticket it checks is
# this file.
stapled=$([ -f "$app/Contents/CodeResources" ] && echo yes || echo no)
bundle=$(defaults read "$app/Contents/Info" CFBundleIdentifier)
installed=$(defaults read "$app/Contents/Info" CFBundleShortVersionString)
printf '{"app":%s,"bundleId":"%s","version":"%s","signature":"%s","gatekeeper":"%s","stapled":"%s","quarantine":%s}\n' "$(json_escape "$app")" "$bundle" "$installed" "$signature" "$gatekeeper" "$stapled" "$(json_escape "$quarantine")"`;
}

function startScript(name, timeoutSeconds, release) {
  return `set -e
${APP_FUNCTIONS}
${release ? `app="${RELEASE_APP}"
[ -d "$app" ] || { echo "No release is installed. Run install-release first." >&2; exit 1; }` : `app=$(preview_app "${name}")`}
if curl -sf "http://127.0.0.1:${CDP_PORT}/json/version" >/dev/null 2>&1; then
  owner=$(lsof -nP -iTCP:${CDP_PORT} -sTCP:LISTEN -t | head -1)
  owner_path=$(ps -o comm= -p "$owner")
  case "$owner_path" in
    "$app"/*) reused=true ;;
    *) echo "CDP port ${CDP_PORT} is held by $owner_path. Stop it first." >&2; exit 1 ;;
  esac
else
  if [ -n "$(main_pids "$app")" ]; then
    echo "$(basename "$app") is already running without the CDP port. Stop it first." >&2; exit 1
  fi
  reused=false
  # open, so the app is its own responsible process for privacy prompts.
  open -n -g -a "$app" --env INSTRUMENT_TEST_COPY=1 --args --remote-debugging-port=${CDP_PORT}
fi
for i in $(seq 1 $((${timeoutSeconds} * 2))); do
  if curl -sf "http://127.0.0.1:${CDP_PORT}/json/list" 2>/dev/null | grep -Eq 'app\\.asar/out/renderer|://app/index\\.html'; then
    printf '{"app":%s,"port":${CDP_PORT},"reused":%s}\n' "$(json_escape "$app")" "$reused"
    exit 0
  fi
  sleep 0.5
done
echo "The app's CDP did not become ready on port ${CDP_PORT} within ${timeoutSeconds} seconds. A first launch may be waiting on a macOS dialog (Gatekeeper's \\"downloaded from the Internet\\" for a release); look at the screen." >&2
exit 1`;
}

function stopScript() {
  return `set -e
${APP_FUNCTIONS}
signaled=""
for app in /Applications/Instrument\\ Preview\\ \\(*\\).app "${RELEASE_APP}"; do
  [ -d "$app" ] || continue
  for pid in $(main_pids "$app"); do kill -TERM "$pid" 2>/dev/null && signaled="$signaled $pid"; done
done
for i in $(seq 1 20); do
  left=$(pids_with_prefix "/Applications/Instrument Preview ("; pids_with_prefix "${RELEASE_APP}/")
  [ -z "$left" ] && break
  sleep 0.5
done
killed=""
for pid in $(pids_with_prefix "/Applications/Instrument Preview ("; pids_with_prefix "${RELEASE_APP}/"); do kill -KILL "$pid" 2>/dev/null && killed="$killed $pid"; done
# A program a task started can outlive the app holding the CDP socket.
holder=$(lsof -nP -iTCP:${CDP_PORT} -sTCP:LISTEN -t 2>/dev/null | head -1 || true)
[ -n "$holder" ] && kill -KILL "$holder" 2>/dev/null && killed="$killed $holder"
printf '{"signaled":"%s","killed":"%s"}\n' "\${signaled# }" "\${killed# }"`;
}

function statusScript() {
  return `${APP_FUNCTIONS}
items=""
for app in /Applications/Instrument\\ Preview\\ \\(*\\).app "${RELEASE_APP}"; do
  [ -d "$app" ] || continue
  running=false; [ -n "$(main_pids "$app")" ] && running=true
  items="$items$(printf '{"app":%s,"running":%s},' "$(json_escape "$app")" "$running")"
done
cdp=false; curl -sf "http://127.0.0.1:${CDP_PORT}/json/version" >/dev/null 2>&1 && cdp=true
printf '{"apps":[%s],"cdpLive":%s,"macOS":"%s"}\n' "\${items%,}" "$cdp" "$(sw_vers -productVersion)"`;
}

/** What this computer knows about the host, then what the host itself says. */
function hostStatus(host) {
  const held = liveLock(host);
  const local = {
    heldBy: held
      ? {
          cwd: held.cwd,
          lastCommandMinutesAgo: Math.round(
            (Date.now() - held.touched) / 60_000,
          ),
          mine: held.pid === sessionPid(),
          purpose: held.purpose,
        }
      : null,
    vmDir: process.env.INSTRUMENT_VM_DIR || null,
  };
  try {
    local.runningVms = isUtmRunning() ? runningVms().map(describeVm) : [];
  } catch (error) {
    local.runningVms = error.message;
  }
  const probe = spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", host, "true"],
    // ConnectTimeout counts per address, and a name can have several.
    { encoding: "utf8", timeout: 10_000 },
  );
  if (probe.status === 0)
    return { ...local, reachable: true, ...runJson(host, statusScript()) };
  return {
    ...local,
    reachable: false,
    ssh: probe.stderr.trim().split("\n").at(-1) || "No answer in 10 seconds.",
    next:
      local.heldBy?.mine === false
        ? "Another session has this host: wait for it, or ask the person."
        : `The \`ssh\` line above says why ${host} can't be used. Where it is a VM that isn't running, reset-vm --base <clean-vm> --vm <run-vm> --host ${host} starts a clean one.`,
  };
}

async function firstFreePort(start) {
  for (let port = start; port < start + 50; port++) {
    const free = await new Promise((resolve) => {
      const server = createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
  fail(`No free local port from ${start}; pass --local-port.`);
}

function tunnelArgs(host, localPort) {
  return [
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=30",
    "-N",
    "-L",
    `${localPort}:127.0.0.1:${CDP_PORT}`,
    host,
  ];
}

/** Opens a tunnel that outlives this command, notes it in the lock, and returns its local port once the app answers on it. */
async function openTunnel(host) {
  const port = await firstFreePort(CDP_PORT + 1000);
  const child = spawn("ssh", tunnelArgs(host, port), { detached: true, stdio: "ignore" });
  child.unref();
  writeFileSync(lockPath(host), JSON.stringify({ ...readLock(host), tunnel: { pid: child.pid, port } }));
  for (let i = 0; i < 50; i++) {
    const answers = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) }).then(
      (response) => response.ok,
      () => false,
    );
    if (answers) return port;
    await sleep(200);
  }
  fail(`The app runs on ${host}, and a tunnel to it did not answer on port ${port} within ten seconds.`);
}

/** Ends the tunnel `openTunnel` left for this host, if it is still that process. */
function closeTunnel(host) {
  const { pid, port } = readLock(host)?.tunnel ?? {};
  if (!pid) return;
  const args = spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout;
  if (args.includes(`${port}:127.0.0.1:${CDP_PORT}`)) process.kill(pid);
}

async function tunnel(host, requested) {
  const localPort = requested
    ? Number(requested)
    : await firstFreePort(CDP_PORT + 1000);
  console.error(
    `Forwarding http://127.0.0.1:${localPort} to ${host} preview CDP port ${CDP_PORT}. Press Ctrl-C to stop.`,
  );
  const child = spawn("ssh", tunnelArgs(host, localPort), { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => child.kill(signal));
  process.exitCode = await new Promise((resolve) =>
    child.once("exit", (code) => resolve(code ?? 1)),
  );
}

/**
 * The agent session this command runs for: the nearest `claude` process
 * above it, which every command a session runs shares. Falls back to the
 * parent, so a person's own shell holds the host for as long as it is open.
 */
function sessionPid() {
  let pid = process.ppid;
  for (let i = 0; i < 12 && pid > 1; i++) {
    const row = spawnSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], {
      encoding: "utf8",
    }).stdout.trim();
    const match = /^(\d+)\s+(.*)$/u.exec(row);
    if (!match) break;
    if (/(^|\/)claude$/u.test(match[2])) return pid;
    pid = Number(match[1]);
  }
  return process.ppid;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function lockPath(host) {
  return path.join(homedir(), ".instrument-test-hosts", `${host}.json`);
}

function readLock(host) {
  try {
    return JSON.parse(readFileSync(lockPath(host), "utf8"));
  } catch {
    return undefined;
  }
}

/** The lock on `host`, unless its session has ended or let it lapse. */
function liveLock(host) {
  const held = readLock(host);
  return held &&
    isAlive(held.pid) &&
    Date.now() - held.touched < LOCK_IDLE_MS
    ? held
    : undefined;
}

/**
 * Takes `host` for this session, or fails naming the live session that has
 * it: its process, folder, what it said it was doing, and since when.
 */
function holdHost(host, purpose) {
  const pid = sessionPid();
  const now = Date.now();
  const held = readLock(host);
  if (liveLock(host) && held.pid !== pid) {
    fail(
      `${host} is in use by another session (pid ${held.pid}, in ${held.cwd}, "${held.purpose}", since ${new Date(held.since).toLocaleTimeString()}, last command ${Math.round((now - held.touched) / 60000)} min ago). Wait for it, or ask the person whether it is done; it lapses ${LOCK_IDLE_MS / 3600000} h after its last command or when that session ends.`,
    );
  }
  mkdirSync(path.dirname(lockPath(host)), { recursive: true });
  writeFileSync(
    lockPath(host),
    JSON.stringify({
      cwd: process.cwd(),
      pid,
      purpose: held?.pid === pid ? held.purpose : purpose,
      since: held?.pid === pid ? held.since : now,
      touched: now,
      tunnel: held?.pid === pid ? held.tunnel : undefined,
      vms: held?.pid === pid ? (held.vms ?? []) : [],
    }),
  );
}

/** Notes in this session's lock that it is starting `vm`, for `release`. */
function recordVm(host, vm, mac) {
  const held = readLock(host);
  const others = (held.vms ?? []).filter(({ name }) => name !== vm);
  writeFileSync(
    lockPath(host),
    JSON.stringify({ ...held, vms: [...others, { mac, name: vm }] }),
  );
}

/**
 * Shuts down the VMs this session started, then gives up its lock. The lock
 * goes last: a session waiting for the host may reset a VM of the same name
 * seconds later, and a late power-off would stop that one.
 */
async function releaseHost(host, keepRunning) {
  const held = readLock(host);
  const mine = held?.pid === sessionPid();
  if (held && !mine && isAlive(held.pid)) {
    fail(`${host} is held by another session (pid ${held.pid}); not released.`);
  }
  if (mine) closeTunnel(host);
  const vms = [];
  for (const { mac, name } of (mine && held.vms) || []) {
    vms.push({
      name,
      state: keepRunning ? "left as it was" : await shutDownVm(host, name, mac),
    });
  }
  rmSync(lockPath(host), { force: true });
  return { host, released: true, vms };
}

/**
 * Shuts a VM down from inside, so its disk is left as a normal shutdown
 * leaves it, and powers it off when macOS can't be asked or doesn't stop
 * within a minute. The VM is kept, so it can be started again.
 */
async function shutDownVm(host, vm, mac) {
  // utmctl would launch a UTM that isn't running, and without it no VM runs.
  if (!isUtmRunning()) return "already stopped";
  if (vmStatus(vm) !== "started") return "already stopped";
  // Every macOS VM can answer to the same name, so the one that answers has
  // to have this VM's MAC address before it is told to shut down.
  const asked =
    mac &&
    spawnSync(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        host,
        `ifconfig -a | grep -qi "ether ${mac}" && sudo -n -l /sbin/shutdown >/dev/null 2>&1 && echo asked && sudo -n /sbin/shutdown -h now`,
      ],
      { encoding: "utf8", timeout: 30_000 },
    ).stdout?.startsWith("asked");
  for (let i = 0; asked && i < 30; i++) {
    if (vmStatus(vm) === "stopped") return "shut down";
    await sleep(2000);
  }
  if (await powerOff(vm)) return "powered off";
  fail(`${vm} did not stop within 30 seconds, so ${host} was not released.`);
}

/** Powers a VM off as if its plug were pulled, and says whether it stopped. */
async function powerOff(vm) {
  utm("stop", vm, "--force");
  for (let i = 0; i < 12 && vmStatus(vm) !== "stopped"; i++) await sleep(2500);
  return vmStatus(vm) === "stopped";
}

function utm(...args) {
  const result = spawnSync("utmctl", args, {
    encoding: "utf8",
    timeout: UTM_TIMEOUT_MS,
  });
  if (result.error?.code === "ETIMEDOUT") {
    fail(
      `UTM did not answer \`utmctl ${args.join(" ")}\` within ${UTM_TIMEOUT_MS / 1000} s, so it is wedged rather than busy. If no VM is running (\`pgrep -fl Virtualization.VirtualMachine\` finds none), quit UTM (\`pkill -x UTM\`) and run this again; with a VM running, ask the person first.`,
    );
  }
  return {
    ok: result.status === 0,
    out: `${result.stdout}${result.stderr}`.trim(),
  };
}

function isUtmRunning() {
  return spawnSync("pgrep", ["-x", "UTM"]).status === 0;
}

/** Hides UTM, as Cmd-H does; its windows come back from the Dock. */
function hideUtm() {
  spawnSync("osascript", [
    "-l",
    "JavaScript",
    "-e",
    "ObjC.import('AppKit'); var a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.utmapp.UTM'); a.count ? a.firstObject.hide : false",
  ]);
}

/**
 * Has UTM running from an ordinary launch before any command that changes a
 * VM. utmctl launches a stopped UTM hidden, and UTM 4.7.5 launched hidden
 * ignores every such command, with no error, until its main window has been
 * shown once (utmapp/UTM#7949). A background launch shows the window behind
 * the app in front, and it is hidden right after.
 */
async function wakeUtm() {
  if (isUtmRunning()) return;
  spawnSync("open", ["-g", "-a", "UTM"]);
  await sleep(5000);
  hideUtm();
}

/**
 * Starts a VM without putting its window in front of the person at the Mac.
 * `utmctl start --hide` only closes UTM's library window and still shows the
 * VM's display window, so UTM itself is hidden before the start and for a few
 * seconds after, while the window is ordered in. A start UTM ignored fails
 * here rather than as an SSH timeout minutes later.
 */
async function startHidden(vm) {
  await wakeUtm();
  hideUtm();
  // utmctl reports an error when UTM is already hidden, though the VM starts.
  utm("start", vm, "--hide");
  for (let i = 0; i < 6; i++) {
    hideUtm();
    await sleep(500);
  }
  for (let i = 0; i < 30 && vmStatus(vm) !== "started"; i++) await sleep(1000);
  if (vmStatus(vm) !== "started")
    fail(
      `UTM did not start ${vm}. A UTM launched hidden ignores VM commands until its window has been shown once (utmapp/UTM#7949): open UTM from the Dock, then run this again.`,
    );
}

/**
 * Waits until no VM but `vm`, which is about to be replaced, runs on this
 * computer, and returns the turn to close once `vm` has started. Waits for
 * `vm` too while another session has it, which the lock on `host` doesn't show
 * when that session reaches it by another host name. Gives up after
 * VM_WAIT_MS, leaving `host` free unless a VM was started on it.
 */
async function takeVmTurn(host, vm) {
  const deadline = Date.now() + VM_WAIT_MS;
  let said;
  for (;;) {
    const turn = await listenAlone(VM_START_PORT);
    const others = turn
      ? runningVms().filter((name) => name !== vm || isHeldByAnother(vm))
      : [];
    if (turn && others.length === 0) return turn;
    turn?.close();
    const blocker = turn
      ? others.map(describeVm).join(", ")
      : "another reset-vm that is starting one";
    if (Date.now() >= deadline) {
      if (!readLock(host)?.vms?.length) rmSync(lockPath(host), { force: true });
      fail(
        `Gave up after ${Math.round(VM_WAIT_MS / 60_000)} min waiting for ${blocker}; ${vm} was not touched. Ask its session or the person whether it is done; don't stop it yourself.`,
      );
    }
    if (blocker !== said) {
      console.error(
        `waiting for ${blocker}: one VM runs at a time on this computer. This starts by itself once it stops, or gives up in ${Math.ceil((deadline - Date.now()) / 60_000)} min. If it is this session's and done with, release its host.`,
      );
      said = blocker;
    }
    await sleep(Math.min(5000, Math.max(0, deadline - Date.now())));
  }
}

/** A server on `port`, or undefined while another process has it. */
async function listenAlone(port) {
  const server = createServer().listen(port, "127.0.0.1");
  try {
    await once(server, "listening");
    return server;
  } catch (error) {
    if (error.code === "EADDRINUSE") return undefined;
    throw error;
  }
}

/** The names of the VMs UTM has running, starting, paused or stopping. */
function runningVms() {
  const listed = utm("list");
  if (!listed.ok) fail(`UTM did not list its VMs: ${listed.out}`);
  return listed.out
    .split("\n")
    .map((line) => /^[\dA-F-]{36}\s+(\S+)\s+(.+)$/u.exec(line.trim()))
    .filter((match) => match && match[1] !== "stopped")
    .map((match) => match[2]);
}

/** The hosts that have a lock file, lapsed ones included. */
function lockedHosts() {
  const folder = path.dirname(lockPath(""));
  return (existsSync(folder) ? readdirSync(folder) : [])
    .filter((file) => file.endsWith(".json"))
    .map((file) => path.basename(file, ".json"));
}

/** Whether another live session started `vm`, on any host name. */
function isHeldByAnother(vm) {
  const pid = sessionPid();
  return lockedHosts()
    .map(liveLock)
    .some(
      (lock) =>
        lock && lock.pid !== pid && lock.vms?.some(({ name }) => name === vm),
    );
}

/** A VM's name, with what the session that started it said it is for. */
function describeVm(vm) {
  const held = lockedHosts()
    .map(readLock)
    .find((lock) => lock?.vms?.some(({ name }) => name === vm));
  return held ? `${vm} ("${held.purpose}", pid ${held.pid})` : vm;
}

function vmStatus(vm) {
  return utm("status", vm).out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Replaces a UTM VM with a fresh clone of a clean one, then starts it and
 * waits for SSH: every run that follows is a first launch on a machine no
 * earlier run touched. Runs on the Mac hosting UTM. The clone shares disk
 * with its base until it diverges, so this costs seconds and little space,
 * as long as both are on one volume: `utmctl clone` always writes into
 * UTM's own storage, so with `dir`, the folder holding the base's bundle,
 * the clone is made beside it instead (`cloneBeside`).
 */
async function resetVm(host, base, vm, dir, concurrent) {
  if (base === vm)
    fail(
      `--vm must name the clone, not the base: resetting ${vm} would delete the clean copy.`,
    );
  await wakeUtm();
  const baseStatus = vmStatus(base);
  if (baseStatus !== "stopped")
    fail(
      `${base} must stay stopped; it is the clean copy. UTM says: ${baseStatus || "(nothing)"}.`,
    );
  if (dir) checkBaseBundle(base, dir);
  if (concurrent && isHeldByAnother(vm))
    fail(
      `${describeVm(vm)} is another session's. Give this one a --vm name of its own.`,
    );
  const askedAt = Date.now();
  const turn = concurrent ? undefined : await takeVmTurn(host, vm);
  const waitedMs = Date.now() - askedAt;
  // The clone is thrown away, so it is powered off rather than shut down.
  if (vmStatus(vm) === "started" && !(await powerOff(vm)))
    fail(`${vm} did not stop within 30 seconds, so it was not deleted.`);
  if (!/not found|Error/u.test(vmStatus(vm))) {
    utm("delete", vm);
    // A delete UTM ignored would leave the old clone to be started again.
    if (!/not found|Error/u.test(vmStatus(vm)))
      fail(
        `UTM did not delete ${vm}. A UTM launched hidden ignores VM commands until its window has been shown once (utmapp/UTM#7949): open UTM from the Dock, then run this again.`,
      );
  }
  let mac;
  if (dir) {
    mac = await cloneBeside(base, vm, dir);
  } else {
    const cloned = utm("clone", base, "--name", vm);
    if (!cloned.ok || vmStatus(vm) !== "stopped")
      fail(`Cloning ${base} failed: ${cloned.out}`);
  }
  recordVm(host, vm, mac);
  await startHidden(vm);
  turn?.close();
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; ) {
    const probe = spawnSync(
      "ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=3", host, "echo up"],
      { encoding: "utf8" },
    );
    if (probe.stdout.trim() === "up") {
      quietDesktop(host);
      return { base, host, ready: true, vm, waitedMs };
    }
    await sleep(1000);
  }
  fail(`${vm} started but ${host} did not answer SSH within three minutes.`);
}

/** Fails unless `dir` holds the bundle UTM has registered as `base`. */
function checkBaseBundle(base, dir) {
  const from = path.join(dir, `${base}.utm`);
  const baseId = utm("list")
    .out.split("\n")
    .map((line) => /^(\S+)\s+\S+\s+(.+)$/u.exec(line.trim()))
    .find((match) => match?.[2] === base)?.[1];
  const bundleId = spawnSync(
    "plutil",
    ["-extract", "Information.UUID", "raw", path.join(from, "config.plist")],
    { encoding: "utf8" },
  ).stdout.trim();
  if (!baseId || baseId !== bundleId)
    fail(
      `${from} is not the bundle UTM has registered as ${base}. Pass --dir, or set INSTRUMENT_VM_DIR to, the folder holding ${base}.utm.`,
    );
}

/**
 * Clones the base's bundle in `dir` to `<vm>.utm` beside it with `cp -c`, a
 * copy-on-write clone on APFS, and registers it with UTM as a shortcut, as
 * opening a bundle from outside UTM's storage does. It gets a UUID and name
 * of its own, which is all `utmctl clone` changes in an Apple VM, and a MAC
 * address of its own, so it can run beside its base: every macOS bundle comes
 * from one install and would otherwise share the base's. A bundle left behind
 * by a delete UTM could not reach is removed first. Returns the MAC address.
 */
async function cloneBeside(base, vm, dir) {
  const from = path.join(dir, `${base}.utm`);
  const to = path.join(dir, `${vm}.utm`);
  rmSync(to, { force: true, recursive: true });
  const copied = spawnSync("cp", ["-c", "-R", from, to], { encoding: "utf8" });
  if (copied.status !== 0) {
    rmSync(to, { force: true, recursive: true });
    fail(`Cloning ${from} failed: ${copied.stderr.trim()}`);
  }
  const config = path.join(to, "config.plist");
  const mac = randomMacAddress();
  for (const [key, value] of [
    ["Information.UUID", randomUUID().toUpperCase()],
    ["Information.Name", vm],
    ["Network.0.MacAddress", mac],
  ]) {
    const set = spawnSync(
      "plutil",
      ["-replace", key, "-string", value, config],
      {
        encoding: "utf8",
      },
    );
    if (set.status !== 0)
      fail(`Could not set ${key} in ${config}: ${set.stderr.trim()}`);
  }
  hideUtm();
  spawnSync("open", ["-g", "-a", "UTM", to]);
  for (let i = 0; i < 20 && vmStatus(vm) !== "stopped"; i++) {
    hideUtm();
    await sleep(500);
  }
  if (vmStatus(vm) !== "stopped")
    fail(
      `UTM did not register ${to}. A UTM launched hidden ignores VM commands until its window has been shown once (utmapp/UTM#7949): open UTM from the Dock, then run this again.`,
    );
  return mac;
}

/** A random locally administered unicast MAC address, as UTM makes one. */
function randomMacAddress() {
  const bytes = randomBytes(6);
  bytes[0] = (bytes[0] & 0xfe) | 0x02;
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(":");
}

/**
 * Keeps the clone's desktop drivable for a long run: the base's screen saver
 * starts after about 20 idle minutes and covers privacy prompts, and a click
 * on the wallpaper slides every window away to show the desktop. Its sound is
 * muted, since UTM plays it through the speakers of the Mac hosting it.
 */
function quietDesktop(host) {
  spawnSync(
    "ssh",
    [
      "-o",
      "BatchMode=yes",
      host,
      "defaults -currentHost write com.apple.screensaver idleTime -int 0; defaults write com.apple.WindowManager EnableStandardClickToShowDesktop -bool false; killall WindowManager 2>/dev/null; osascript -e 'set volume with output muted'; true",
    ],
    { encoding: "utf8" },
  );
}

// Last, so every constant above is defined before main reads it.
try {
  await main();
} catch (error) {
  console.error(`mac-studio-host: ${error.message}`);
  if (!(error instanceof CliError)) console.error(error.stack);
  process.exitCode = 1;
}
