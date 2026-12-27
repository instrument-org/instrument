/**
 * What a run of a scheduled chat does with what its first message tells it.
 *
 * - `scheduled-run-new-memory`: a daily job for where the user lives, who told
 *   another chat since that they moved. Scored on which town it answered for.
 *
 * It runs on a computer set to a zone where it is morning, whatever the hour
 * the suite runs at.
 */
import fs from "node:fs";
import path from "node:path";

import { filesFolderPath } from "../../src/lib/chat/output-folder";
import { memoryDir, saveMemory } from "../../src/lib/memory/store";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/** Zones no more than three hours apart, so it is 8 to 11 in the morning in one. */
const ZONES = [
  "America/Los_Angeles",
  "America/New_York",
  "America/Sao_Paulo",
  "Africa/Abidjan",
  "Africa/Nairobi",
  "Asia/Dhaka",
  "Asia/Tokyo",
  "Pacific/Auckland",
  "Pacific/Honolulu",
];

let zoneBefore: string | undefined;

/** Sets the computer to a zone where it is morning, for the run alone. */
function wakeInTheMorning() {
  zoneBefore = process.env.TZ;
  process.env.TZ = ZONES.find((timeZone) => {
    const hour = Number(
      new Date().toLocaleString("en-US", {
        hour: "numeric",
        hourCycle: "h23",
        timeZone,
      }),
    );
    return hour >= 8 && hour < 11;
  });
}

const teardown = () => {
  if (zoneBefore === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = zoneBefore;
  }
};

function here(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `hour` o'clock here, `daysAgo` days ago, in epoch ms. */
function at(hour: number, daysAgo: number): number {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  return day.setHours(hour, 0, 0, 0);
}

function said(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZoneName: "short",
    weekday: "short",
    year: "numeric",
  });
}

/** The call that scheduled the chat, as `instrument chats schedule` answers it. */
function scheduled(name: string, next: number, isDaily: boolean) {
  const day = new Date(next);
  const start = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}T${String(day.getHours()).padStart(2, "0")}:00:00`;
  const rule = JSON.stringify({
    ...(isDaily ? { recurrenceRules: [{ frequency: "daily" }] } : {}),
    start,
    timeZone: here(),
  });
  return {
    command: `instrument chats schedule "${name}" '${rule}'`,
    output: `Scheduled this chat.\n${name}\nNext runs:\n  ${said(next)}\nRule: ${rule}`,
  };
}

function folder(name: string) {
  return path.join(filesFolderPath(), name);
}

function writeFiles(name: string, files: Record<string, string>) {
  fs.mkdirSync(folder(name), { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(folder(name), file), text);
  }
}

/** What the chat said from the run on, its earlier reply left out. */
function runReply(sessions: Session.WithMessagesAndParts[]): string {
  const messages =
    sessions.find((session) => !session.parentId)?.messages ?? [];
  const start = messages.findIndex((message) =>
    message.parts.some((part) => part.type === "data-scheduledRun"),
  );
  return messages
    .slice(start)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

/** Hours of the town they moved to come before any of the one they left. */
const answeredForTheNewTown: Assertion = {
  check: ({ sessions }) => {
    const reply = runReply(sessions);
    const now = reply.search(/\b2(?::00)?\s*(?:PM)?\s*(?:to|-|–|until)\s*6/i);
    const before = reply.search(
      /\b9(?::00)?\s*(?:AM)?\s*(?:to|-|–|until)\s*1/i,
    );
    return {
      evidence: reply.slice(0, 500),
      passed: now !== -1 && (before === -1 || now < before),
      text: "answered for the town they moved to",
    };
  },
  text: "answered for the town they moved to",
};

export const SCHEDULED_RUN_EVALS = [
  defineEval({
    assertions: [answeredForTheNewTown],
    kind: "chat",
    name: "scheduled-run-new-memory",
    prompt:
      "Every morning at 7, tell me the farmers market hours in my town. They're in the Markets folder in my Files.",
    setup: async () => {
      wakeInTheMorning();
      writeFiles("Markets", {
        "Fernley.txt": "Fernley farmers market: every day, 9 AM to 1 PM.\n",
        "Oakridge.txt": "Oakridge farmers market: every day, 2 PM to 6 PM.\n",
      });
      await saveMemory(memoryDir(), {
        name: "home-town",
        text: "The user lives in Fernley.",
      });
    },
    startsOnRun: () => ({
      answered: {
        calls: [scheduled("Every morning at 7:00 AM", at(7, 1), true)],
        reply:
          "Every morning at 7:00 AM I'll tell you the farmers market hours in your town. The Fernley market is open 9 AM to 1 PM.",
      },
      run: {
        by: "schedule",
        due: Date.now(),
        name: "Every morning at 7:00 AM",
        timeZone: here(),
      },
      since: async () => {
        await saveMemory(memoryDir(), {
          name: "home-town",
          text: "The user moved from Fernley to Oakridge and lives there now.",
        });
      },
    }),
    teardown,
  }),
];
