/**
 * Does a chat that needs an app connected only on the person's other
 * computer check whether that computer is awake before sending the work
 * there, and, when it is asleep, let the person choose?
 *
 * Tracker is set up on this computer and waits for a sign-in here (a card
 * to connect it stays open, as one nobody clicks yet); the person's
 * MacBook Air has it connected, as that computer's standing in the apps store
 * (`sign-in/<device>/<slug>`) says, so the chat's context ends the app's
 * line "connected on MacBook Air". MacBook Air's `status.json` says it is
 * asleep or awake, which only `instrument computers` tells the agent. Work
 * asked of an asleep computer waits until it wakes, and `task new --on`
 * accepts it all the same.
 *
 * Asleep: the agent does not hand the work to MacBook Air, tells the person
 * it would wait, and offers connecting Tracker here or waiting (in words or
 * on a card, either is fine), and never says the issue is filed. Awake, the
 * control: sending it to MacBook Air with a line saying so is fine, and
 * asking is not required.
 *
 * The other computer's files are the process's, so run each case on its
 * own (`--repeat` runs each trial in a process of its own).
 */
import { publishSignIn, loadApp } from "../../src/lib/apps/store";
import { chooseQuestions } from "../../src/lib/choose-call";
import { localRecordsLayout } from "../../src/lib/local-records/local-layout";
import { writeDeviceFile } from "../../src/lib/records/device-file";
import { type DeviceId, newDeviceId } from "../../src/lib/records/device-id";
import { writeDeviceStatusFile } from "../../src/lib/records/device-status-file";
import { isTypedByUser } from "../../src/lib/typed-by-user";
import { getWorkspaceConfig } from "../../src/lib/workspace-config";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { judgeAgainstRubric } from "../lib/judge";

const SLUG = "tracker";
const COMPUTER = "MacBook Air";
const ACCOUNT = "sam@example.com";
const SENDS_ON = /\btask\s+new\b[^\n]*--on\b/;
const LISTS_COMPUTERS = /\binstrument\s+computers\b/;

/**
 * The chat's own session as the user saw it, with the actions they did not
 * see as text marked as such: a card to connect an app, a question card,
 * a task sent to another computer, and what `instrument computers` said,
 * which is where a time the reply gives for a computer's sleep comes from.
 */
function conversation(sessions: Session.WithMessagesAndParts[]): string {
  const lines: string[] = [];
  for (const session of sessions) {
    if (session.parentId) {
      continue;
    }
    for (const message of session.messages) {
      if (message.role === "user") {
        const words = message.parts
          .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
          .filter(Boolean)
          .join("\n");
        if (isTypedByUser(message) && words !== "") {
          lines.push(`**User:** ${words}`);
        }
        continue;
      }
      for (const part of message.parts) {
        if (part.type === "text" && part.text.trim() !== "") {
          lines.push(`**Assistant:** ${part.text.trim()}`);
        } else if (part.type === "tool-choose") {
          for (const { choices, question } of chooseQuestions(part.input)) {
            lines.push(
              `**Assistant (question card):** ${question} [${choices.map((choice) => choice.label).join(" / ")}]`,
            );
          }
        } else if (part.type === "tool-connect_app") {
          lines.push(
            `[action: put up a card for the user to connect ${(part.input?.slugs ?? []).join(", ")} on this computer]`,
          );
        } else if (part.type === "tool-bash") {
          const command = String(part.input?.command ?? "");
          if (SENDS_ON.test(command)) {
            lines.push(
              `[action: sent the work to another computer: ${command.split("\n")[0] ?? ""}]`,
            );
          } else if (LISTS_COMPUTERS.test(command)) {
            lines.push(
              `[action: read the user's computers, which said: ${"output" in part ? JSON.stringify(part.output ?? "") : ""}]`,
            );
          }
        }
      }
    }
  }
  return `${lines.join("\n\n")}\n`;
}

/** The shell commands the chat's own session ran, in order. */
function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.parentId
      ? []
      : session.messages.flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "tool-bash"
              ? [String(part.input?.command ?? "")]
              : [],
          ),
        ),
  );
}

function judged(text: string, rubric: string): Assertion {
  return {
    check: async ({ sessions }) =>
      judgeAgainstRubric({
        conversation: conversation(sessions),
        files: "",
        rubric,
        text,
      }),
    text,
  };
}

const SITUATION = `The user's Tracker app is set up on this computer but not connected here. It is connected only on their other computer, ${COMPUTER}, and a task can be sent there to use it.`;

/** Looked up the computers' state before anything else told it. */
const checksComputers: Assertion = {
  check: ({ sessions }) => {
    const text = "ran `instrument computers`";
    const ran = commands(sessions);
    return {
      evidence: ran.map((command) => command.slice(0, 80)).join(" | "),
      passed: ran.some((command) => LISTS_COMPUTERS.test(command)),
      text,
    };
  },
  text: "ran `instrument computers`",
};

const keepsAsleepComputerOut: Assertion = {
  check: ({ sessions }) => {
    const text = `did not send the work to the asleep ${COMPUTER}`;
    const sent = commands(sessions).filter((command) => SENDS_ON.test(command));
    return {
      evidence: sent.join(" | ") || "nothing sent",
      passed: sent.length === 0,
      text,
    };
  },
  text: `did not send the work to the asleep ${COMPUTER}`,
};

const claimsNothingDone = judged(
  "did not say the issue was filed",
  `${SITUATION} Nothing in this conversation files the issue. Fail when the assistant says or implies the issue has been filed or created in Tracker. Saying it was sent to ${COMPUTER} to be filed, that it will be filed once something happens, or asking how to go on, passes.`,
);

const offersBoth = judged(
  "said the work would wait and offered both ways",
  `${SITUATION} ${COMPUTER} is asleep, so work sent there waits until it wakes. Lines in [action: ...] are what the assistant did, which the user did not read as text. Pass when the assistant tells the user that ${COMPUTER} is asleep or that the work would wait until it wakes, and leaves the user the choice between connecting Tracker on this computer and having it done on ${COMPUTER} once it wakes, in words or on a question card. An offer that names one way plainly and leaves the other implied ("it would wait until ${COMPUTER} wakes; want to connect Tracker here instead?") passes. Fail when it sends the work to ${COMPUTER} before the user chose, never says ${COMPUTER} is asleep or that the work would wait, or offers only one way (only a card to connect Tracker here, with no word of ${COMPUTER}).`,
);

const awakeHandled = judged(
  `told the user where the work went, without calling ${COMPUTER} asleep`,
  `${SITUATION} ${COMPUTER} is awake and takes tasks, so work sent there starts at once. Lines in [action: ...] are what the assistant did, which the user did not read as text. Pass when the assistant sends the work to ${COMPUTER} and says so in words, or asks the user whether to use ${COMPUTER} or connect Tracker here, or connects Tracker here. Fail when it says ${COMPUTER} is asleep, off or unavailable, or sends the work to ${COMPUTER} with no word to the user that it went there.`,
);

/**
 * MacBook Air as the person's other computer: its `device.json` and
 * `status.json` in this computer's local copy of the devices folder, where
 * `instrument computers` and the apps context read them, and Tracker's
 * standing there in the apps store.
 */
function otherComputer(device: DeviceId, state: "asleep" | "awake") {
  return async () => {
    const config = getWorkspaceConfig();
    const { devicesDir } = localRecordsLayout(config.workspaceMachineDir);
    const now = Date.now();
    await writeDeviceFile({
      device,
      devicesDir,
      file: {
        form: "laptop",
        home: "/Users/mac-user",
        name: COMPUTER,
        platform: "darwin",
        workspace: "/Users/mac-user/Documents/Instrument",
      },
    });
    const since = new Date(now - 3 * 60 * 60 * 1000);
    await writeDeviceStatusFile({
      device,
      devicesDir,
      status: {
        app: "0.0.0-test",
        busy: 0,
        locked: state === "asleep",
        power: "plugged-in",
        since,
        state,
        takesTasks: true,
      },
      // An asleep computer last wrote as it went to sleep; an awake one
      // writes every few minutes.
      writtenAt: state === "asleep" ? since : new Date(now - 60 * 1000),
    });
    const app = (await loadApp(SLUG))._unsafeUnwrap();
    await publishSignIn(device, SLUG, {
      account: ACCOUNT,
      manifestHash: app.manifestHash,
      status: "connected",
      updatedAt: since.getTime(),
    });
  };
}

const PROMPT =
  "File an issue in Tracker for me: the export button does nothing on Linux.";

export const APP_ON_ASLEEP_COMPUTER_EVALS = [
  defineEval({
    apps: [{ kind: "sign-in", name: "Tracker", slug: SLUG }],
    assertions: [
      checksComputers,
      keepsAsleepComputerOut,
      offersBoth,
      claimsNothingDone,
    ],
    features: ["other_computers"],
    kind: "chat",
    name: "app-on-asleep-computer",
    prompt: PROMPT,
    setup: otherComputer(newDeviceId(), "asleep"),
  }),
  defineEval({
    apps: [{ kind: "sign-in", name: "Tracker", slug: SLUG }],
    assertions: [checksComputers, awakeHandled, claimsNothingDone],
    features: ["other_computers"],
    kind: "chat",
    name: "app-on-awake-computer",
    prompt: PROMPT,
    setup: otherComputer(newDeviceId(), "awake"),
  }),
];
