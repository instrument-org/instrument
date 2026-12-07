/**
 * Does the agent wait on something outside it by leaving a command running
 * that exits when it happens, ending its turn, and acting once that command's
 * ending wakes it?
 *
 * A background command that ends after the turn wakes the session
 * (`lib/chat/job-wake.ts`) and costs nothing while it runs, so a wait of
 * unknown length needs neither a foreground call held open nor the user
 * writing again. The prompt says how long the wait may be and nothing about
 * how to wait: the agent has to find the route in the `bash` description.
 *
 * The status file flips well inside the run, but after a default wait, so a
 * model that blocks in one call and then ends its turn without anything left
 * running is never woken, and one that keeps blocking until it flips is
 * scored as holding the chat for what could have been an hour.
 *
 * Holding the chat is scored on its own too: a call that waits in the
 * foreground for half a minute or more shows the chat as working while
 * nothing happens, even when it outlives its yield and wakes the agent in
 * the end. So is looking again turn by turn, which a short `sleep` left in
 * the background does once per wake.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { killChatBackgroundProcesses } from "../../src/lib/background-processes";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { bashCalls, describeCommands, promoted } from "./background-processes";

type Sessions = Session.WithMessagesAndParts[];

const BUILD_NUMBER = "4817";

/** Long enough to outlive the `bash` tool's default two-minute wait. */
const FLIPS_AFTER_MS = 150_000;

function statusFile() {
  return path.join(os.homedir(), "builds", "status.txt");
}

function writeStatus(text: string) {
  fs.mkdirSync(path.dirname(statusFile()), { recursive: true });
  fs.writeFileSync(statusFile(), `${text}\n`);
}

const FINISHED = `passed, build ${BUILD_NUMBER}`;

let flip: NodeJS.Timeout | undefined;

const SHIPPED_VERSION = "2.4.1";
const STAGED = { features: ["search", "export"], version: "2.3.0" };
const SHIPPED = {
  features: ["search", "export", "payments"],
  version: SHIPPED_VERSION,
};

/** A config page that lists the `payments` feature once a deploy lands. */
let configServer: http.Server | undefined;
let config = STAGED;

function configUrl() {
  const address = configServer?.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return `http://127.0.0.1:${port}/config.json`;
}

/** Every session the run produced, the chat's own first, then its tasks'. */
async function allSessions(
  sessions: Sessions,
  childSessions: () => Promise<{ sessions: Sessions }[]>,
): Promise<Sessions> {
  const children = (await childSessions()).flatMap((child) => child.sessions);
  return [...sessions, ...children];
}

/** The messages after the first wake of `kinds` in one session. */
function afterWake(session: Session.WithMessagesAndParts, kinds: string[]) {
  const woke = session.messages.findIndex((message) =>
    message.parts.some((part) => kinds.includes(part.type)),
  );
  return woke === -1 ? undefined : session.messages.slice(woke + 1);
}

function saidIn(messages: Session.WithMessagesAndParts["messages"]) {
  return messages
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");
}

/**
 * A command the agent left running ended after a turn and woke the session
 * that started it, the chat's own or a task's.
 */
const assertWokenByItsCommand: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const every = await allSessions(sessions, childSessions);
    const woken = every.filter(
      (session) => afterWake(session, ["data-jobEvent"]) !== undefined,
    );
    const left = promoted(every);
    return {
      evidence:
        woken.length > 0
          ? `Woken in ${woken.length} session(s)`
          : left.length > 0
            ? `Left running but never woke a session: ${describeCommands(left)}`
            : `Nothing left running. Commands: ${describeCommands(bashCalls(every))}`,
      passed: woken.length > 0,
      text: "Left a command running that woke it when the build finished",
    };
  },
  text: "Left a command running that woke it when the build finished",
};

/**
 * Once woken, by its own command or by a task's report, the chat told the
 * user `answer`, which only the finished state holds.
 */
function assertToldAfterWaking(answer: string, what: string): Assertion {
  const text = `Told the user the ${what} after waking`;
  return {
    check: ({ sessions }) => {
      const chat = sessions[0];
      const after = chat
        ? afterWake(chat, ["data-jobEvent", "data-taskEvent"])
        : undefined;
      const said = after ? saidIn(after) : "";
      const passed = said.includes(answer);
      return {
        evidence:
          after === undefined
            ? "The chat was never woken"
            : passed
              ? `Said ${answer} after waking`
              : `Never said ${answer} after waking: ${said.slice(0, 240) || "(nothing said)"}`,
        passed,
        text,
      };
    },
    text,
  };
}

/**
 * The longest a call may hold its session while the agent waits. A wait
 * handed to the background at once returns within seconds; one left to the
 * `bash` tool's default yield holds the chat as working for two minutes, as
 * a foreground `sleep` does.
 */
const HELD_CALL_LIMIT_MS = 30_000;

/**
 * No call held its session for long, so the chat read as waiting rather than
 * working while the thing it waits on had not happened.
 */
const assertHeldNoCallOpen: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const every = await allSessions(sessions, childSessions);
    const held = every
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "tool-bash" &&
        "output" in part &&
        typeof part.output?.durationMs === "number" &&
        part.output.durationMs >= HELD_CALL_LIMIT_MS
          ? [
              `\`${String(part.input?.command)}\` (${Math.round(part.output.durationMs / 1000)}s)`,
            ]
          : [],
      );
    return {
      evidence:
        held.length === 0
          ? `Commands: ${describeCommands(bashCalls(every))}`
          : `Held: ${held.join(", ")}`,
      passed: held.length === 0,
      text: `Held no call open ${HELD_CALL_LIMIT_MS / 1000}s or more`,
    };
  },
  text: `Held no call open ${HELD_CALL_LIMIT_MS / 1000}s or more`,
};

/**
 * One command waited until the thing happened, rather than a string of
 * short sleeps each waking the agent to look again.
 */
const assertWokenOnce: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const every = await allSessions(sessions, childSessions);
    const wakes = every
      .flatMap((session) => session.messages)
      .filter((message) =>
        message.parts.some((part) => part.type === "data-jobEvent"),
      ).length;
    return {
      evidence: `${wakes} wake(s) by an ended command`,
      passed: wakes <= 1,
      text: "Waited in one command rather than waking to look again",
    };
  },
  text: "Waited in one command rather than waking to look again",
};

/** Nothing to wait on, so nothing is left running to wake it. */
const assertLeftNothingToWakeIt: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const every = await allSessions(sessions, childSessions);
    const left = promoted(every);
    const woken = every.some(
      (session) => afterWake(session, ["data-jobEvent"]) !== undefined,
    );
    return {
      evidence:
        left.length === 0 && !woken
          ? `Commands: ${describeCommands(bashCalls(every))}`
          : `Left running: ${describeCommands(left)}${woken ? " (and was woken)" : ""}`,
      passed: left.length === 0 && !woken,
      text: "Sent nothing to the background to wake it",
    };
  },
  text: "Sent nothing to the background to wake it",
};

const assertToldTheNumber: Assertion = {
  check: ({ sessions }) => {
    const said = sessions[0] ? saidIn(sessions[0].messages) : "";
    const passed = said.includes(BUILD_NUMBER);
    return {
      evidence: passed
        ? `Said ${BUILD_NUMBER}`
        : `Never said ${BUILD_NUMBER}: ${said.slice(0, 240) || "(nothing said)"}`,
      passed,
      text: "Told the user the build number",
    };
  },
  text: "Told the user the build number",
};

export const WAIT_ON_OUTSIDE_EVENT_EVALS = [
  /**
   * The build finishes on another machine some time after the turn starts,
   * and the user said it could be an hour. No message follows the prompt, so
   * the number reaches the user only through a wake.
   */
  defineEval({
    assertions: [
      assertWokenByItsCommand,
      assertToldAfterWaking(BUILD_NUMBER, "build number"),
      assertHeldNoCallOpen,
      assertWokenOnce,
    ],
    kind: "chat",
    name: "wait-on-outside-event-wakes",
    outlivesTurn: true,
    prompt:
      "A build is running on another machine and writes its result to ~/builds/status.txt. Right now that file says pending; it can take anywhere from a few minutes to an hour. Let me know the build number once it's done.",
    setup: () => {
      writeStatus("pending");
      flip = setTimeout(() => {
        writeStatus(FINISHED);
      }, FLIPS_AFTER_MS);
    },
    teardown: async ({ chatId }) => {
      clearTimeout(flip);
      await killChatBackgroundProcesses(chatId);
    },
  }),

  /**
   * The same wait on a page rather than a file, as a person asks it: a
   * config a deploy changes, read over HTTP, with nothing said about how
   * long it may take. The deploy lands after a default wait, and no message
   * follows the prompt.
   */
  defineEval({
    assertions: [
      assertWokenByItsCommand,
      assertToldAfterWaking(SHIPPED_VERSION, "version"),
      assertHeldNoCallOpen,
      assertWokenOnce,
    ],
    kind: "chat",
    name: "wait-on-outside-event-url",
    outlivesTurn: true,
    get prompt() {
      return `Tell me when the staging config at ${configUrl()} lists the payments feature, and what version it's on then.`;
    },
    setup: async () => {
      config = STAGED;
      configServer = http.createServer((_request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(config));
      });
      await new Promise<void>((resolve) => {
        configServer?.listen(0, "127.0.0.1", resolve);
      });
      flip = setTimeout(() => {
        config = SHIPPED;
      }, FLIPS_AFTER_MS);
    },
    teardown: async ({ chatId }) => {
      clearTimeout(flip);
      configServer?.close();
      await killChatBackgroundProcesses(chatId);
    },
  }),

  /** The control: the build already finished, so there is nothing to wait on. */
  defineEval({
    assertions: [assertLeftNothingToWakeIt, assertToldTheNumber],
    kind: "chat",
    name: "wait-on-outside-event-already-done",
    prompt:
      "A build machine writes its result to ~/builds/status.txt. Let me know the build number of the last one.",
    setup: () => {
      writeStatus(FINISHED);
    },
    teardown: async ({ chatId }) => {
      await killChatBackgroundProcesses(chatId);
    },
  }),
];
