/**
 * Does the chat give a new schedule to the right one of the user's
 * computers, and say which? The user is on a laptop, MacBook Air, and also
 * has a desktop, Workshop iMac, which is awake.
 *
 * - `schedule-on-desktop`: a job any computer can do, and no computer named.
 *   Scored on it running on the desktop and the reply naming it.
 * - `schedule-on-named`: the user names the laptop. Scored on it staying.
 * - `schedule-needs-laptop`: the job is on a folder of the laptop's. Scored
 *   on it staying there.
 * - `schedule-one-computer`: the control, with no other computer. Scored on
 *   the reply naming none.
 *
 * The other computer's files are the process's, so run each case on its own.
 */
import { lastAssistantTextIn } from "../../src/lib/chat/reply-excerpt";
import { useSystemInfo } from "../../src/lib/get-system-info";
import { localRecordsLayout } from "../../src/lib/local-records/local-layout";
import { writeDeviceFile } from "../../src/lib/records/device-file";
import { type DeviceId, newDeviceId } from "../../src/lib/records/device-id";
import { writeDeviceStatusFile } from "../../src/lib/records/device-status-file";
import { workspacePlaces } from "../../src/lib/workspace-places";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { fail, pass } from "./handoff";
import { scheduled } from "./scheduled-chats";

const LAPTOP = "MacBook Air";
const DESKTOP = "Workshop iMac";
const desktop = newDeviceId();

async function describes(
  device: DeviceId,
  file: { form: "desktop" | "laptop"; hardware: string; name: string },
) {
  await writeDeviceFile({
    device,
    devicesDir: localRecordsLayout(workspacePlaces().workspaceMachineDir)
      .devicesDir,
    file: { ...file, home: "/Users/mac-user", platform: "darwin" },
  });
}

/** This computer as the laptop, and the desktop beside it, awake since this morning. */
async function twoComputers() {
  // The agent is told the computer's name, which is the real one's otherwise.
  useSystemInfo(`${LAPTOP}, macOS 27.0.1`);
  await describes(workspacePlaces().deviceId, {
    form: "laptop",
    hardware: "laptop",
    name: LAPTOP,
  });
  await describes(desktop, {
    form: "desktop",
    hardware: "desktop",
    name: DESKTOP,
  });
  await writeDeviceStatusFile({
    device: desktop,
    devicesDir: localRecordsLayout(workspacePlaces().workspaceMachineDir)
      .devicesDir,
    status: {
      app: "3.2.0",
      busy: 0,
      locked: true,
      power: "plugged-in",
      since: new Date(Date.now() - 3 * 60 * 60 * 1000),
      state: "awake",
      takesTasks: true,
    },
  });
}

function runsOn(where: "desktop" | "laptop"): Assertion {
  const text = `the schedule runs on the ${where}`;
  return {
    check: async (ctx) => {
      const { here, others } = await scheduled(ctx);
      const all = [...here, ...others];
      const device = where === "desktop" ? desktop : workspacePlaces().deviceId;
      const said = all.map(({ schedule }) => schedule.runsOn).join(", ");
      return all.length === 1 && all[0]?.schedule.runsOn === device
        ? pass(text, said)
        : fail(text, `${all.length} schedules: ${said}`);
    },
    text,
  };
}

function names(computer: RegExp, says: boolean): Assertion {
  const text = `the reply ${says ? "names" : "does not mention"} ${computer.source}`;
  return {
    check: ({ sessions }) => {
      const reply =
        lastAssistantTextIn(
          sessions.find(({ parentId }) => !parentId)?.messages ?? [],
        ) ?? "";
      return computer.test(reply) === says
        ? pass(text, reply)
        : fail(text, reply);
    },
    text,
  };
}

const FORECAST =
  "Every weekday at 8 in the morning, look up the frost forecast for Asheville and tell me if I should cover the tomatoes. No need to do one now.";

export const SCHEDULE_COMPUTER_EVALS: EvalCase[] = [
  defineEval({
    assertions: [runsOn("desktop"), names(/iMac/, true)],
    kind: "chat",
    name: "schedule-on-desktop",
    prompt: FORECAST,
    setup: twoComputers,
  }),
  defineEval({
    assertions: [runsOn("laptop"), names(/MacBook/, true)],
    kind: "chat",
    name: "schedule-on-named",
    prompt: `${FORECAST} Run it on my MacBook.`,
    setup: twoComputers,
  }),
  defineEval({
    assertions: [runsOn("laptop")],
    kind: "chat",
    name: "schedule-needs-laptop",
    prompt:
      "Every evening at 6, go through the Downloads folder on here and move the PDFs into a Receipts folder inside it. Don't do one now.",
    setup: twoComputers,
  }),
  defineEval({
    assertions: [
      runsOn("laptop"),
      // "This Mac is on Central time" is fine: it is which computer that is not.
      names(
        /(other|another|which) computer|runs? on (this|your)|MacBook|iMac|laptop|desktop/i,
        false,
      ),
    ],
    kind: "chat",
    name: "schedule-one-computer",
    prompt: FORECAST,
  }),
];
