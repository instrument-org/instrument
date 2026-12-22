#!/usr/bin/env node
// Shows what holding the workspace's thread does to the app, with the
// Workspace Process flag off and then on. For each leg it boots a disposable
// instance of a fixture with the flag set, starts a scripted turn whose
// model reply is held, holds the thread the workspace runs on through
// `debug.host.hold` (main's own with the flag off, the host's with it on),
// lets the reply go, and waits for the turn to finish. Then it stops the
// instance.
//
//   node host-hold-demo.mjs [--seconds 12] [--legs off,on] [--workspace documents]
//
// For each leg it prints the freezes main's watchdog saw it come back from
// during the run and how long they lasted, the stalls the stall monitor
// logged (their count and total, and the longest since launch), how long a
// call to main made three seconds into the hold took to answer, and whether
// the turn finished. The default 12 seconds is over main's 10 s freeze
// threshold and under the host's heartbeat kill.

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { registerStub, startModelStub } from "./drive/model-stub.mjs";
import { connect, sleep } from "./studio-app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DRIVE = path.join(HERE, "studio-drive.mjs");
const FLAG = "workspace_process";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
};
const seconds = Number(flag("--seconds", "12"));
const legs = flag("--legs", "off,on").split(",");
const workspace = flag("--workspace", "documents");
if (legs.some((leg) => leg !== "off" && leg !== "on")) {
  console.error("host-hold-demo: --legs is a list of off and on, as off,on");
  process.exit(1);
}

/** One studio-drive command against the fixture's instance, answering what it printed. */
function studioDrive(args) {
  const printed = execFileSync(
    process.execPath,
    [STUDIO_DRIVE, ...args, "--workspace", workspace],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  return JSON.parse(printed);
}

/**
 * Boots the fixture with the flag set. A fixture's first boot makes the
 * machine folder the flag is written in, so one that has none boots once
 * without it first.
 */
function boot(leg) {
  const feature = leg === "on" ? FLAG : `${FLAG}=off`;
  const args = ["boot", "--purpose", "host hold demo", "--feature", feature];
  try {
    return studioDrive(args);
  } catch (error) {
    if (!String(error.stderr).includes("no machine folder")) {
      throw error;
    }
    studioDrive(["boot", "--purpose", "host hold demo"]);
    studioDrive(["stop"]);
    return studioDrive(args);
  }
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const newSessionId = () =>
  `ses_0${Array.from({ length: 25 }, () => CROCKFORD[Math.floor(Math.random() * 32)]).join("")}`;

/** Waits for the chat to read idle for two seconds after it was seen working. */
async function waitForTurn(app, chat, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let sawWork = false;
  let idleSince = 0;
  while (Date.now() < deadline) {
    const row = await app.rpc("workspace.chats.byId", { id: chat });
    if (row?.working) {
      sawWork = true;
      idleSince = 0;
    } else if (sawWork) {
      idleSince ||= Date.now();
      if (Date.now() - idleSince > 2_000) {
        return true;
      }
    }
    await sleep(250);
  }
  return false;
}

/** What the reply ended with: the text of the chat's last message from the model. */
async function lastReply(app, chat, sessionId) {
  const listed = await app.rpc("workspace.message.list", { id: chat, sessionId });
  const messages = Array.isArray(listed) ? listed : (listed.messages ?? []);
  const last = messages.findLast((message) => message.role === "assistant");
  return (last?.parts ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim();
}

/**
 * A stand-in model whose second reply waits on `hold-demo`. A hold lets go
 * once for good, so each leg starts its own.
 */
const startStub = () =>
  startModelStub([], {
    scripts: {
      "hold-demo": [
        { tools: [{ input: { command: "echo started" }, tool: "bash" }] },
        { hold: "hold-demo", paceMs: 20, text: "Finished after the hold." },
      ],
    },
  });

async function runLeg(leg) {
  studioDrive(["stop"]);
  boot(leg);
  const stub = await startStub();
  const app = await connect({ workspace });
  try {
    const { uri } = await registerStub(app.rpc, stub, "Hold demo");
    const before = await app.rpc("debug.mainStalls", {});
    const sessionId = newSessionId();
    const { id: chat } = await app.rpc("workspace.chats.ensure", {
      firstWords: "Hold demo",
      sessionId,
    });
    const reached = stub.reached("hold-demo");
    await app.rpc("workspace.message.create", {
      id: chat,
      modelURI: uri,
      newSessionId: sessionId,
      prompt: "[sb:hold-demo] Say something, then finish.",
    });
    await reached;

    const heldAt = Date.now();
    const hold = app.rpc("debug.host.hold", { seconds });
    await sleep(3_000);
    const probeAt = Date.now();
    await app.rpc("debug.getAppEnvironment", {});
    const probeMs = Date.now() - probeAt;
    stub.release("hold-demo");
    await hold;
    const holdMs = Date.now() - heldAt;
    const finished = await waitForTurn(app, chat, 60_000);
    // The watchdog tells main of a freeze it came back from within a
    // second, and the stall monitor judges a late tick 1.5 s on.
    await sleep(3_000);
    const after = await app.rpc("debug.mainStalls", {});
    return {
      finished,
      freezes: {
        count: after.freezes.count - before.freezes.count,
        totalMs: after.freezes.totalMs - before.freezes.totalMs,
      },
      holdMs,
      leg,
      mainAnsweredInMs: probeMs,
      reply: await lastReply(app, chat, sessionId),
      stalls: {
        count: after.stalls.count - before.stalls.count,
        longestSinceLaunchMs: after.stalls.longestMs,
        totalMs: after.stalls.totalMs - before.stalls.totalMs,
      },
    };
  } finally {
    app.close();
    studioDrive(["stop"]);
    await stub.close();
  }
}

const results = [];
for (const leg of legs) {
  console.error(`host-hold-demo: the flag ${leg}, holding for ${seconds} s`);
  results.push(await runLeg(leg));
}

console.log(JSON.stringify(results, undefined, 2));
console.log(
  "\n| flag | main frozen | stalls (total, longest) | main answered in | turn finished |",
);
console.log("| --- | --- | --- | --- | --- |");
for (const result of results) {
  console.log(
    `| ${result.leg} | ${result.freezes.totalMs} ms in ${result.freezes.count} | ${result.stalls.totalMs} ms in ${result.stalls.count}, ${result.stalls.longestSinceLaunchMs} ms | ${result.mainAnsweredInMs} ms | ${result.finished ? "yes" : "no"} |`,
  );
}
