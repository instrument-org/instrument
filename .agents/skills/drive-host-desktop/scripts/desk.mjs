// Drives a test host's desktop through the Cua Driver running in that host's
// interactive session, and prints compact text: accessibility trees as
// Markdown, images as local file paths.
//
//   node desk.mjs <host> run -e '<JavaScript>' | run <file> | run -
//   node desk.mjs words
//   node desk.mjs <host> <tool> [key=value ...] [--json '{...}']
//   node desk.mjs <host> tools
//   node desk.mjs <host> describe <tool>
//   node desk.mjs <host> stop
//
// `run` runs a script of several steps in the words `words` lists, which find
// a window or a control by name as they act and wait for what comes next
// (words.mjs). It prints one line a step, then what the script returned, or
// what is on screen where it stopped.
//
// `window=<text>` resolves pid and window_id from the first window whose title
// or app name contains <text>. `el=<n>` addresses element [n] of the most
// recent tree read on that host. `input action=key|type|click|move ...` sends
// keyboard and pointer input through the host's own input command, where the
// driver cannot (GNOME on Wayland). `out=<path>` saves the picture a tool
// returns there, and has get_window_state take one. `text=true` prints the
// words in the picture, each line after its click point, read on this Mac.
//
// The driver scopes its sessions and tree snapshots to one MCP connection, so
// a tree read in one run could not be acted on in the next if each run
// connected on its own. The first run for a host therefore starts a broker in
// the background that holds one connection over SSH, and every run talks to it
// over a local socket. It exits after BROKER_IDLE_MS without a request.

import { spawn } from "node:child_process";
import {
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect as connectSocket, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { text as readAll } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import {
  resolveWithin,
  scriptPlaces,
  stoppedLine,
  wordsModule,
} from "../../studio-chrome-devtools/scripts/drive/script.mjs";
import { vocabulary } from "../../studio-chrome-devtools/scripts/drive/vocabulary.mjs";
import { createWords, WORD_NAMES } from "./words.mjs";

const MAX_IMAGE_DIMENSION = 1280;
const BROKER_IDLE_MS = 15 * 60 * 1000;
const BROKER_START_TIMEOUT_MS = 20_000;
const STATE_DIR = path.join(tmpdir(), "desk");
// Sockets live in /tmp because a Unix socket path, plus the suffix ssh adds
// to its control socket while creating it, is capped near 104 bytes on macOS.
const SOCKET_DIR = "/tmp";
const SSH_OPTIONS = [
  "-T",
  "-o",
  "BatchMode=yes",
  "-o",
  "ControlMaster=auto",
  "-o",
  `ControlPath=${SOCKET_DIR}/desk-%C`,
  "-o",
  "ControlPersist=600",
];
const PROFILE_PATH = "~/.instrument/studio-host.json";
const HOST_PATTERN = /^[\w.-]+$/u;

/** The tools whose own `text` argument is what they type. */
const TYPES_TEXT = new Set([
  "browser_type",
  "clipboard_write",
  "input",
  "page",
  "type_text",
  "type_text_chars",
]);

class CliError extends Error {}

try {
  const argv = process.argv.slice(2);
  if (argv[0] === "--broker") await broker(argv[1]);
  else await main(argv);
} catch (error) {
  console.error(`desk: ${error.message}`);
  if (!(error instanceof CliError)) console.error(error.stack);
  process.exitCode = 1;
}

/** Prints this file's header comment, which lists the commands. */
function printHelp() {
  const [header] = /^\/\/.*(?:\n\/\/.*)*/mu.exec(
    readFileSync(import.meta.filename, "utf8"),
  );
  console.log(header.replaceAll(/^\/\/ ?/gmu, ""));
}

async function main(argv) {
  if (
    argv.length === 0 ||
    argv[0] === "help" ||
    argv.some((arg) => arg === "--help" || arg === "-h")
  ) {
    return printHelp();
  }
  if (argv[0] === "words") return console.log(wordList());
  const [host, tool, ...rest] = argv;
  if (host === "tools" || host === "describe") {
    fail(
      `Name the host first: desk.mjs <host> ${host}${host === "describe" ? " <tool>" : ""}.`,
    );
  }
  if (!host || !tool) {
    fail(
      "Usage: desk.mjs <host> <tool> [key=value ...] [--json '{...}'] | tools | describe <tool> | stop",
    );
  }
  if (!HOST_PATTERN.test(host)) fail(`Invalid host ${JSON.stringify(host)}.`);
  if (tool === "stop") {
    await requestBroker(host, "broker/stop", {}, { start: false }).catch(
      () => {},
    );
    return;
  }
  if (tool === "tools") {
    return printTools(await requestBroker(host, "tools/list"));
  }
  if (tool === "describe") {
    return printDescription(await requestBroker(host, "tools/list"), rest[0]);
  }
  if (tool === "input") return sendInput(host, parseArguments(rest));
  const call = (name, args) =>
    requestBroker(host, "tools/call", { name, arguments: args });
  if (tool === "run") return runScript(host, call, rest);
  const { grep, out, text, ...parsed } = parseArguments(rest);
  // `text` is the words to type for the tools that type, and a picture's words for the rest.
  const readsPicture = text === true && !TYPES_TEXT.has(tool);
  if (text !== undefined && !readsPicture) parsed.text = text;
  if ((out !== undefined || readsPicture) && tool === "get_window_state") {
    parsed.include_screenshot = true;
  }
  const args = await resolveArguments(call, host, tool, parsed);
  await printResult(host, tool, await call(tool, args), {
    grep,
    out,
    readsPicture,
  });
}

/** The words a script has, as SKILL.md lists them. */
function wordList() {
  return vocabulary(
    readFileSync(path.join(import.meta.dirname, "words.mjs"), "utf8"),
  );
}

/**
 * Runs a script of words over the broker's connection, printing each step as
 * it ends. A failed step stops it, and what was on screen is printed before
 * the line that says why.
 */
async function runScript(host, call, rest) {
  const [first, second] = rest;
  const body =
    first === "-e"
      ? second
      : first === "-"
        ? await readAll(process.stdin)
        : first && readFileSync(first, "utf8");
  if (!body?.trim()) {
    fail(
      "Nothing to run. Usage: run -e '<JavaScript>', run <file>, or run - with the script on stdin.",
    );
  }
  mkdirSync(STATE_DIR, { recursive: true });
  const file = path.join(STATE_DIR, `run-${process.pid}.mjs`);
  writeFileSync(file, wordsModule(body, WORD_NAMES));
  const places = scriptPlaces({
    file,
    isWords: true,
    names: WORD_NAMES,
    text: body,
  });
  // A broker another checkout started may not know to answer this.
  const desktop = await requestBroker(host, "broker/desktop").catch(
    async () => (await readProfile(host)).desktop,
  );
  const system = desktop.mcp.startsWith("/Users/")
    ? "mac"
    : /\.exe\b/iu.test(desktop.mcp)
      ? "windows"
      : "linux";
  const { describeScreen, words } = createWords({
    call,
    input: desktop.input
      ? (request) =>
          run(
            "ssh",
            [...SSH_OPTIONS, host, desktop.input],
            JSON.stringify(request),
          )
      : undefined,
    onStep: ({ label, ms, notes, ok }) =>
      console.log(
        `${ok ? "✓" : "✗"} ${label}  ${ms} ms${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`,
      ),
    picture: async (out) => {
      const result = await call("get_desktop_state", {
        max_image_dimension: MAX_IMAGE_DIMENSION,
      });
      const [taken] = savePictures(host, "screen", result, out);
      if (!taken) fail("The driver returned no picture of the screen.");
      // What a picture's pixels are multiplied by to be the screen's, for the
      // host's own input command; the driver's clicks map them themselves.
      const scale = result.structuredContent?.frame_scale ?? 1;
      const lines = await pictureText(taken);
      return { file: taken, lines: lines.map((line) => ({ ...line, scale })) };
    },
    ssh: (command) =>
      run("ssh", [
        ...SSH_OPTIONS,
        host,
        system === "windows" ? inPowerShell(command) : command,
      ]).catch((/** @type {unknown} */ error) =>
        fail(hostCommandReason(messageOf(error))),
      ),
    system,
  });
  try {
    const script = await import(pathToFileURL(file).href).catch(
      (/** @type {unknown} */ error) =>
        fail(places.syntaxError() ?? messageOf(error)),
    );
    const value = await resolveWithin(script.default(words, {}));
    if (value !== undefined) {
      console.log(
        typeof value === "string" ? value : JSON.stringify(value, null, 1),
      );
    }
  } catch (error) {
    process.exitCode = 1;
    const screen = await describeScreen().catch(
      (/** @type {unknown} */ reason) =>
        `The screen could not be read: ${messageOf(reason)}`,
    );
    console.log(
      `\n${screen}\n\n${stoppedLine(places.message(error), places.of(error))}`,
    );
  } finally {
    rmSync(file, { force: true });
  }
}

/** A command line that runs PowerShell as written. Encoded, so no quoting is lost on the way. */
function inPowerShell(command) {
  const script = `$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
${command}`;
  return `powershell -NoProfile -OutputFormat Text -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
}

/** Why a command on the host failed, on one line. PowerShell writes its errors as XML, a line to an element. */
function hostCommandReason(message) {
  const errors = [...message.matchAll(/<S S="Error">([^<]*)<\/S>/gu)].map(
    ([, line]) =>
      line
        .replaceAll("_x000D__x000A_", "")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&amp;", "&"),
  );
  const lines = errors.length > 0 ? errors : message.split("\n");
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4)
    .join(" / ");
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function fail(message) {
  throw new CliError(message);
}

function socketPath(host) {
  return path.join(SOCKET_DIR, `desk-${host}.sock`);
}

function logPath(host) {
  return path.join(STATE_DIR, `${host}-broker.log`);
}

/** One request per socket connection: a JSON line out, a JSON line back. */
async function requestBroker(host, method, params = {}, { start = true } = {}) {
  let socket;
  try {
    socket = await openSocket(socketPath(host));
  } catch (error) {
    if (!start) throw error;
    socket = await startBroker(host);
  }
  socket.write(`${JSON.stringify({ method, params })}\n`);
  const reply = JSON.parse(await readLine(socket));
  socket.end();
  if (reply.error) fail(reply.error);
  return reply.result;
}

function openSocket(file) {
  return new Promise((resolve, reject) => {
    const socket = connectSocket(file);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

function readLine(socket) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline !== -1) resolve(buffer.slice(0, newline));
    });
    socket.once("error", reject);
    socket.once("close", () => reject(new CliError("The broker hung up.")));
  });
}

async function startBroker(host) {
  mkdirSync(STATE_DIR, { recursive: true });
  const log = openSync(logPath(host), "w");
  spawn(process.execPath, [process.argv[1], "--broker", host], {
    detached: true,
    stdio: ["ignore", log, log],
  }).unref();
  const deadline = Date.now() + BROKER_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(150);
    try {
      return await openSocket(socketPath(host));
    } catch {
      // Not listening yet.
    }
  }
  let detail = "";
  try {
    detail = readFileSync(logPath(host), "utf8").trim();
  } catch {
    // No log to show.
  }
  fail(`The broker for ${host} did not start.${detail ? `\n${detail}` : ""}`);
}

async function broker(host) {
  if (!HOST_PATTERN.test(host ?? "")) fail("--broker needs a host.");
  const { desktop } = await readProfile(host);
  const command = desktop?.mcp;
  if (typeof command !== "string" || command === "") {
    fail(
      `${host} has no desktop.mcp in ${PROFILE_PATH}. See the drive-host-desktop skill's host enrollment.`,
    );
  }
  const driver = await connectDriver(host, command);
  const file = socketPath(host);
  rmSync(file, { force: true });
  let idle;
  const shutdown = (code) => {
    rmSync(file, { force: true });
    driver.close();
    process.exit(code);
  };
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => shutdown(0), BROKER_IDLE_MS);
  };
  driver.onClose((message) => {
    console.error(message);
    shutdown(1);
  });
  const answer = async (socket) => {
    resetIdle();
    try {
      const { method, params } = JSON.parse(await readLine(socket));
      if (method === "broker/stop") {
        socket.end(`${JSON.stringify({ result: {} })}\n`);
        return shutdown(0);
      }
      const result =
        method === "broker/desktop"
          ? desktop
          : await driver.request(method, params);
      socket.end(`${JSON.stringify({ result })}\n`);
    } catch (error) {
      socket.end(`${JSON.stringify({ error: error.message })}\n`);
    }
  };
  const server = createServer((socket) => void answer(socket));
  server.listen(file);
  process.on("SIGTERM", () => shutdown(0));
  resetIdle();
}

/**
 * The host profile is the file the test-studio-on-* helpers already read.
 * `cat` is an alias of Get-Content in Windows PowerShell, and both shells
 * expand `~`, so one command reads it on every host.
 */
async function readProfile(host) {
  const output = await run("ssh", [
    ...SSH_OPTIONS,
    host,
    `cat ${PROFILE_PATH}`,
  ]);
  try {
    return JSON.parse(output.replace(/^﻿/u, ""));
  } catch {
    fail(`${host}: ${PROFILE_PATH} is not JSON.`);
  }
}

/**
 * Keyboard and pointer input through the host's own input command
 * (`desktop.input` in its profile), for a desktop where the driver cannot
 * deliver raw input. On GNOME Wayland that is scripts/mutter-input.py, which
 * goes through Mutter's RemoteDesktop API with no consent prompt. The request
 * travels as JSON on stdin, so nothing in it has to survive a shell.
 */
async function sendInput(host, request) {
  const command = (await readProfile(host)).desktop?.input;
  if (typeof command !== "string" || command === "") {
    fail(
      `\`input\` is only for GNOME on Wayland, and ${host} has no desktop.input in ${PROFILE_PATH}. Use the driver's own tools: press_key key=return, hotkey keys='["cmd","shift","g"]', type_text text=…, or click x= y=, each with scope=desktop.`,
    );
  }
  if (!request.action) {
    fail(
      'Pass action=key keys=\'["ctrl","l"]\', action=type text=…, or action=click x= y= [button=right] [count=2].',
    );
  }
  console.log(
    (
      await run("ssh", [...SSH_OPTIONS, host, command], JSON.stringify(request))
    ).trim(),
  );
}

function run(command, args, input) {
  const child = spawn(command, args, {
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (input !== undefined) child.stdin.end(input);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new CliError(`${command} exited ${code}: ${stderr.trim()}`));
    });
  });
}

async function connectDriver(host, command) {
  const child = spawn("ssh", [...SSH_OPTIONS, host, command], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const pending = new Map();
  let closed;
  let buffer = "";
  let nextId = 0;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("{")) continue;
      const message = JSON.parse(line);
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new CliError(message.error.message));
      else waiter.resolve(message.result);
    }
  });
  child.on("close", (code) => {
    const message = `The driver connection closed (${code}).${stderr ? `\n${driverNotice(stderr)}` : ""}`;
    for (const waiter of pending.values()) {
      waiter.reject(new CliError(message));
    }
    pending.clear();
    closed?.(message);
  });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method, params = {}) => {
    const id = ++nextId;
    send({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) =>
      pending.set(id, { resolve, reject }),
    );
  };
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "desk", version: "1" },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  return {
    request,
    onClose: (callback) => (closed = callback),
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

/** Drops the driver's update banner, which it prints on every start. */
function driverNotice(stderr) {
  return stderr
    .split("\n")
    .filter((line) => !/is available|Update with|Release notes/u.test(line))
    .join("\n")
    .trim();
}

function parseArguments(rest) {
  const args = {};
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index];
    if (token === "--json") {
      Object.assign(args, JSON.parse(rest[++index] ?? "{}"));
      continue;
    }
    const equals = token.indexOf("=");
    if (equals < 1) fail(`Expected key=value, got ${JSON.stringify(token)}.`);
    args[token.slice(0, equals)] = parseValue(token.slice(equals + 1));
  }
  return args;
}

function parseValue(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+(\.\d+)?$/u.test(raw)) return Number(raw);
  if (raw.startsWith("[") || raw.startsWith("{")) return JSON.parse(raw);
  return raw;
}

async function resolveArguments(call, host, tool, args) {
  const resolved = { ...args };
  if ("window" in resolved) {
    const query = String(resolved.window).toLowerCase();
    delete resolved.window;
    const listing = await call("list_windows", {});
    const match = listing.structuredContent?.windows?.find(
      (window) =>
        window.title?.toLowerCase().includes(query) ||
        window.app_name?.toLowerCase().includes(query),
    );
    if (!match) fail(`No window matches ${JSON.stringify(query)}.`);
    resolved.pid = match.pid;
    resolved.window_id = match.window_id;
  }
  if ("el" in resolved) {
    const snapshot = readState(host).snapshot;
    if (!snapshot) fail("el= needs a tree read first (get_window_state).");
    resolved.element_token = `${snapshot}:${resolved.el}`;
    delete resolved.el;
  }
  if (tool === "get_window_state") {
    resolved.include_screenshot ??= false;
  }
  if (tool === "get_window_state" || tool === "get_desktop_state") {
    resolved.max_image_dimension ??= MAX_IMAGE_DIMENSION;
  }
  return resolved;
}

function readState(host) {
  try {
    return JSON.parse(
      readFileSync(path.join(STATE_DIR, `${host}.json`), "utf8"),
    );
  } catch {
    return {};
  }
}

function writeState(host, state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(path.join(STATE_DIR, `${host}.json`), JSON.stringify(state));
}

/**
 * `grep=<text>` keeps only the tree lines containing <text>, matched against
 * the whole line, so it finds a control by role as well as by name
 * (`grep=button`), which the driver's own `query` does not.
 */
async function printResult(
  host,
  tool,
  result,
  { grep, out, readsPicture } = {},
) {
  const structured = result.structuredContent;
  if (tool === "get_window_state" && structured?.snapshot_id) {
    writeState(host, { snapshot: structured.snapshot_id });
    const { app_name, window_title, pid, window_id, snapshot_id } = structured;
    console.log(
      `${app_name ?? "?"} "${window_title ?? ""}" pid=${pid} window_id=${window_id} snapshot=${snapshot_id} elements=${structured.returned_element_count ?? structured.element_count}/${structured.total_element_count ?? "?"}${structured.truncated ? " (truncated)" : ""}`,
    );
    if (structured.tree_markdown) {
      const lines = structured.tree_markdown.trimEnd().split("\n");
      const needle =
        grep === undefined ? undefined : String(grep).toLowerCase();
      console.log(
        (needle === undefined
          ? lines
          : lines.filter((line) => line.toLowerCase().includes(needle))
        ).join("\n"),
      );
    }
  } else {
    for (const part of result.content ?? []) {
      if (part.type === "text") console.log(part.text.trimEnd());
    }
    if (tool === "list_windows") printUnlistedWindows(result);
  }
  const files = savePictures(host, tool, result, out);
  for (const file of files) {
    console.log(`image: ${file}`);
    if (!readsPicture) continue;
    const lines = await pictureText(file);
    console.log(
      lines.map(({ text, x, y }) => `${x},${y} ${text}`).join("\n") ||
        "No text found",
    );
  }
  if (result.isError) process.exitCode = 1;
  else if (files.length === 0 && (out !== undefined || readsPicture)) {
    fail(
      `${tool} returned no picture${out === undefined ? " to read" : `, so nothing was saved to ${out}`}.`,
    );
  }
}

/** Lists the windows a driver only counted, as older macOS ones do. */
function printUnlistedWindows({ content, structuredContent }) {
  const printed = (content ?? []).map((part) => part.text ?? "").join("\n");
  for (const {
    app_name,
    pid,
    title,
    window_id,
  } of structuredContent?.windows ?? []) {
    if (printed.includes(`[window_id: ${window_id}]`)) continue;
    console.log(
      `- ${app_name} (pid ${pid}) "${title ?? ""}" [window_id: ${window_id}]`,
    );
  }
}

/** Writes the pictures a tool returned, to `out` when it is named, and returns their paths. */
function savePictures(host, tool, result, out) {
  const { dir, ext, name } = path.parse(
    out === undefined
      ? path.join(STATE_DIR, `${host}-${tool}-${Date.now()}.png`)
      : path.resolve(String(out)),
  );
  return (result.content ?? [])
    .filter((part) => part.type === "image")
    .map((part, index) => {
      const file = path.join(
        dir,
        `${name}${index ? `-${index + 1}` : ""}${ext}`,
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, Buffer.from(part.data, "base64"));
      return file;
    });
}

/** The lines of text in a picture, each with the middle of its box in the picture's pixels. */
async function pictureText(file) {
  if (process.platform !== "darwin")
    fail("Reading the words in a picture needs a Mac.");
  return JSON.parse(
    await run("osascript", [
      "-l",
      "JavaScript",
      path.join(import.meta.dirname, "picture-text.js"),
      file,
    ]),
  );
}

function printTools(listing) {
  for (const tool of listing.tools) {
    console.log(`${tool.name}: ${firstSentence(tool.description)}`);
  }
}

function printDescription(listing, name) {
  const tool = listing.tools.find((candidate) => candidate.name === name);
  if (!tool) fail(`No tool named ${JSON.stringify(name)}.`);
  console.log(`${tool.name}: ${firstSentence(tool.description)}`);
  const required = new Set(tool.inputSchema?.required ?? []);
  for (const [key, schema] of Object.entries(
    tool.inputSchema?.properties ?? {},
  )) {
    if (key === "session") continue;
    const type = schema.enum
      ? schema.enum.join("|")
      : (schema.type ?? "object");
    console.log(
      `  ${key}${required.has(key) ? "*" : ""} (${type}): ${firstSentence(schema.description ?? "")}`,
    );
  }
}

function firstSentence(text) {
  const flat = (text ?? "").replace(/\s+/gu, " ").trim();
  const end = flat.search(/[.!?](\s|$)/u);
  return end === -1 ? flat : flat.slice(0, end + 1);
}
