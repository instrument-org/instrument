#!/usr/bin/env node
// The first-launch proof, with no model: one tool-server process, driven over
// the same MCP transport the tester uses. A brand-new person's launch:
//
//   setup      welcome, then whatever steps this build has, each passed by
//              its button's label; the server's sign-in happens unseen, and a
//              screen greets the seeded name
//   a reply    the chat the app lands in, a first message, a reply
//
// What a step did is checked from outside the tester's view: the chat's
// records on disk and the tool server's own log.
//
//   FRT_FIRST_LAUNCH_ACCOUNT=<account file> node proof-fresh.mjs --port <cdp port> --inspect <port> --run <run folder> --chats <chats folder>

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

import { connect } from "./lib/screen.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv[argv.indexOf(name) + 1];
const run = path.resolve(flag("--run"));
const chats = flag("--chats");
const page = "";
const inspect = flag("--inspect");
const here = import.meta.dirname;
const PER_CALL_LIMIT_MS = 240_000;

const server = spawn(process.execPath, [path.join(here, "lib/mcp-server.mjs")], {
  env: {
    ...process.env,
    FRT_INSPECT_PORT: inspect,
    FRT_MAX_ACTIONS: "300",
    FRT_MAX_MINUTES: "60",
    FRT_PORT: flag("--port"),
    FRT_RUN_DIR: run,
  },
  stdio: ["pipe", "pipe", "inherit"],
});
const waiting = new Map();
createInterface({ input: server.stdout }).on("line", (line) => {
  const message = JSON.parse(line);
  waiting.get(message.id)?.(message);
});
let id = 0;
const request = (method, params) =>
  new Promise((resolve) => {
    id++;
    waiting.set(id, resolve);
    server.stdin.write(`${JSON.stringify({ id, jsonrpc: "2.0", method, params })}\n`);
  });

const calls = [];
const checks = [];
const SAID = { i_expect: "proof", i_see: "proof", reaction: "proof" };
let lastPng = null;

async function call(name, args = {}) {
  const began = Date.now();
  const reply = await request("tools/call", {
    arguments: name === "look" ? {} : { ...SAID, ...args },
    name,
  });
  const ms = Date.now() - began;
  const texts = reply.result.content.filter((part) => part.type === "text").map((part) => part.text);
  const image = reply.result.content.find((part) => part.type === "image");
  lastPng = image ? createHash("sha1").update(image.data).digest("hex") : lastPng;
  calls.push({ ms, name, text: texts.join(" | ") });
  console.log(
    `${String(calls.length).padStart(2)} ${name.padEnd(12)} ${String(ms).padStart(6)} ms  ${texts.join(" | ").slice(0, 130)}`,
  );
  if (reply.result.isError || ms > PER_CALL_LIMIT_MS) {
    throw new Error(`call ${calls.length} (${name}) failed: ${texts.join(" ")}`);
  }
  // The server says so when the app restarted under an action and it was not
  // made. Doing it again then is acting on what the call returned, as a
  // tester would, not a wait of this script's own.
  if (texts.some((text) => text.includes("so it did not happen"))) {
    await call(name, args);
  }
  return texts.join(" | ");
}
const click = (x, y) => call("click", { x, y });

function check(name, passed, detail = "") {
  checks.push({ detail, name, passed });
  console.log(`   ${passed ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  if (!passed) {
    throw new Error(`check failed: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

/** Asks the app's main process something, on a connection closed at once. */
async function main(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${inspect}/json/list`)).json();
  const cdp = await connect(target.webSocketDebuggerUrl);
  try {
    const { result, exceptionDetails } = await cdp.send(
      "Runtime.evaluate",
      {
        awaitPromise: true,
        expression: `(async () => { const electron = process.getBuiltinModule("node:module").createRequire(process.execPath)("electron"); ${expression} })()`,
        returnByValue: true,
      },
      10_000,
    );
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  } finally {
    cdp.close();
  }
}
/**
 * The app window the tester is looking at: the newest of its visible ones,
 * since setup's window comes up over the app's.
 */
const OWN =
  'const own = electron.webContents.getAllWebContents().filter((each) => each.getType() === "window" && each.getURL().includes("/renderer/")).sort((a, b) => b.id - a.id)[0];';
/** What the app's own window says, as text. */
const windowText = () =>
  main(
    `${OWN} return own.executeJavaScript("document.body.innerText");`,
  );
/**
 * Where on the screen the last thing reading `text` is, for a click whose
 * place depends on how a reply happened to wrap. Only the place comes from
 * here; the click itself goes through the tester's tools.
 */
const locate = (text) =>
  main(
    `${OWN} return own.executeJavaScript(${JSON.stringify(
      `(() => { const all = [...document.querySelectorAll("a, button, span, [role=button]")].filter((node) => node.textContent.includes(${JSON.stringify("__TEXT__")}) && node.getClientRects().length > 0); const node = all.at(-1); if (!node) return null; const box = node.getBoundingClientRect(); return { x: Math.round(box.x + Math.min(box.width / 2, 60)), y: Math.round(box.y + box.height / 2) }; })()`,
    )}.replace("__TEXT__", ${JSON.stringify(text)}));`,
  );
/**
 * Where the visible control labeled `label` is (its text's first line, which
 * leaves out a key hint under it, its accessible name or its placeholder), or null. Only the place comes from here; the click
 * itself goes through the tester's tools.
 */
const find = (label) =>
  main(
    `${OWN} return own.executeJavaScript(${JSON.stringify(
      `(() => { const want = __LABEL__; const all = [...document.querySelectorAll("button, a, [role=button], [role=menuitem], [role=tab], [role=option], textarea, input, [contenteditable=true]")].filter((node) => node.getClientRects().length > 0 && [(node.innerText ?? "").trim().split("\\n")[0].trim(), node.getAttribute("aria-label"), node.getAttribute("placeholder")].includes(want)); const node = all.at(-1); if (!node) return null; const box = node.getBoundingClientRect(); return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }; })()`,
    )}.replace("__LABEL__", ${JSON.stringify(JSON.stringify(label))}));`,
  );
/** Clicks the control labeled `label`, failing the proof when there is none. */
async function press(label) {
  const at = await find(label);
  check(`"${label}" is on screen`, at !== null);
  return click(at.x, at.y);
}
/**
 * Setup, whatever its steps are in this build: presses the first of these
 * labels on each screen until none shows. Returns whether a step restarted
 * the app and the text of every screen it passed.
 */
const SETUP_BUTTONS = ["Use it anyway", "Get started", "Continue", "Skip", "Not now", "Open Instrument", "Done"];
async function walkSetup() {
  const screens = [];
  let restarted = false;
  for (let round = 0; round < 15; round++) {
    const text = await windowText();
    screens.push(text);
    console.log(`   screen: ${text.slice(-260).replaceAll("\n", " / ")}`);
    let next = null;
    for (const label of SETUP_BUTTONS) {
      next ??= await find(label);
    }
    if (!next) {
      return { restarted, screens };
    }
    restarted = (await click(next.x, next.y)).includes("closed its window") || restarted;
  }
  throw new Error("setup did not end in 15 screens");
}
/** Where the message box is: the last visible one, the chat's own. */
const messageBox = () =>
  main(
    `${OWN} return own.executeJavaScript(${JSON.stringify(
      `(() => { const node = [...document.querySelectorAll("[contenteditable=true], textarea")].filter((each) => each.getClientRects().length > 0).at(-1); if (!node) return null; const box = node.getBoundingClientRect(); return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }; })()`,
    )});`,
  );
/** How far each open copy of the seeded page is scrolled, and how tall it is. */
const pageScrolls = () =>
  main(
    `const out = []; for (const each of electron.webContents.getAllWebContents()) { if (each.getType() === "webview" && decodeURI(each.getURL()).endsWith(${JSON.stringify(path.basename(page))})) out.push(await each.executeJavaScript("({ height: document.documentElement.scrollHeight, view: innerHeight, y: Math.round(scrollY) })")); } return out;`,
  );

/** How many times `marker` is in the chats' records: once is the prompt, twice a reply. */
function seen(marker) {
  let count = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(at);
      } else if (entry.name.endsWith(".jsonl")) {
        count += readFileSync(at, "utf8").split(marker).length - 1;
      }
    }
  };
  if (existsSync(chats)) {
    walk(chats);
  }
  return count;
}

/** Scrolls where a copy of the page is showing and checks the picture and the page both moved. */
async function scrollsAndPaints(where, x, y, expectCopies) {
  const before = lastPng;
  const start = await pageScrolls();
  check(`${where}: the page is open`, start.length >= expectCopies, `${start.length} open`);
  check(
    `${where}: the page is taller than its view`,
    start.every((each) => each.height > each.view * 2),
    JSON.stringify(start),
  );
  await call("scroll", { amount: 900, x, y });
  const end = await pageScrolls();
  check(
    `${where}: scrolling moved the page`,
    end.filter((each) => each.y >= 600).length >= expectCopies,
    JSON.stringify(end),
  );
  check(`${where}: the screenshot changed with it`, lastPng !== before);
  return calls.length;
}

const stamp = Date.now().toString(36).toUpperCase();
const marker = `QUINCE${stamp}`;
let outcome = "passed";
const startedAt = Date.now();
const shots = {};
try {
  await request("initialize", { capabilities: {}, protocolVersion: "2024-11-05" });
  await call("look");
  shots.firstScreen = calls.length;
  const first = await windowText();
  check("the first screen is the first-launch welcome", /Welcome to Instrument/.test(first) && !/new Instrument/.test(first), first.slice(-200));
  // The server signs in where setup asks which AI to use, unseen.
  const setup = await walkSetup();
  shots.name = calls.length;
  check("setup greets the seeded name", setup.screens.some((text) => text.includes(flag("--greets"))));
  check(
    "the server signed in during setup, out of view",
    readFileSync(path.join(run, "steps.jsonl"), "utf8").includes('"rigNote":"first-launch-sign-in"'),
  );
  check("setup never showed the sign-in step", !setup.screens.some((text) => /Which AI should Instrument use/.test(text)));
  shots.landing = calls.length;
  const box = await messageBox();
  check("the app lands with a message box", box !== null, (await windowText()).slice(-200).replaceAll("\n", " | "));
  await click(box.x, box.y);
  await call("type_text", { text: `Reply with exactly this one word and nothing else: ${marker}` });
  await call("press_key", { key: "Enter" });
  let replied = false;
  for (let round = 0; round < 30 && !replied; round++) {
    await call("wait", { seconds: 5 });
    replied = seen(marker) >= 2;
  }
  check("a first message in a new chat got a reply", replied);
  await call("look");
  shots.reply = calls.length;
} catch (error) {
  outcome = `FAILED: ${error.message}`;
}
server.stdin.end();
server.kill();
const steps = existsSync(path.join(run, "steps.jsonl"))
  ? readFileSync(path.join(run, "steps.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
  : [];
const longest = calls.reduce((a, b) => (b.ms > a.ms ? b : a), { ms: 0, name: "none" });
const result = {
  calls: calls.length,
  checks,
  longestCall: { ms: longest.ms, name: longest.name, number: calls.indexOf(longest) + 1 },
  outcome,
  perCallLimitMs: PER_CALL_LIMIT_MS,
  rigNotes: steps.filter((step) => step.rigNote).map((step) => `${step.rigNote} at step ${step.step}`),
  // The numbered screenshot that shows each thing, under shots/.
  shots,
  totalSeconds: Math.round((Date.now() - startedAt) / 1000),
};
writeFileSync(path.join(run, "proof.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ ...result, checks: `${checks.filter((each) => each.passed).length}/${checks.length} passed` }));
process.exit(outcome === "passed" ? 0 : 1);
