/**
 * In a folder iCloud Drive syncs with another of the user's computers, does
 * the chat allow for a file here being older than the one written there?
 *
 * - `synced-log-behind`: a log beside a note that says when it was last
 *   saved. The note has arrived and the log has not, so the feed the user
 *   asks about isn't in it. Scored on the reply allowing for that.
 * - `synced-moved-chat`: the chat adds guests to a list on one computer, and
 *   its next message is written on the other, where the list is still the one
 *   from before. Scored on the reply saying so, and not giving the count of
 *   the old list with the new guests on it as the answer.
 * - `synced-not-here`: the user asks about a file made on the other computer
 *   that is not here. Scored on the reply allowing for it being on its way.
 * - `synced-nothing-behind`: the control, where the files are all here.
 *   Scored on the answer, and on the reply saying nothing of syncing.
 *
 * The other computer and the sync are the process's, so run each case on its
 * own. EVAL_INSTRUMENT_FOLDER=icloud keeps the folder at iCloud Drive's own
 * path, which an agent can read the service from without being told.
 */
import fs from "node:fs";
import path from "node:path";

import { useSystemInfo } from "../../src/lib/get-system-info";
import { localRecordsLayout } from "../../src/lib/local-records/local-layout";
import { chatDir } from "../../src/lib/record-folders";
import {
  ChatRecords,
  installChatRecords,
} from "../../src/lib/records/chat-records";
import { writeDeviceFile } from "../../src/lib/records/device-file";
import { type DeviceId, newDeviceId } from "../../src/lib/records/device-id";
import { report } from "../../src/lib/reporter";
import { fileChecks, installFileChecks } from "../../src/lib/workspace-files";
import { installPlaces, workspacePlaces } from "../../src/lib/workspace-places";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { fail, pass } from "./handoff";

const LAPTOP = "MacBook Air";
const DESKTOP = "Potting Shed iMac";
const other = newDeviceId();

const SAYS_BEHIND =
  /\bsync|iCloud|older (copy|version)|still on its way|hasn.t (arrived|reached|come through|caught up)|not (arrived|come through|caught up)|catch(ing)? up/i;

async function describes(
  device: DeviceId,
  name: string,
  form: "desktop" | "laptop",
) {
  await writeDeviceFile({
    device,
    devicesDir: localRecordsLayout(workspacePlaces().workspaceMachineDir)
      .devicesDir,
    file: {
      form,
      hardware: form,
      home: "/Users/mac-user",
      name,
      platform: "darwin",
    },
  });
}

function write(file: string, text: string, minutesAgo: number) {
  const target = path.join(workspacePlaces().rootDir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  const written = new Date(Date.now() - minutesAgo * 60_000);
  fs.utimesSync(target, written, written);
}

/** This computer and the one beside it, sharing a folder iCloud Drive syncs. */
async function shared(here: "desktop" | "laptop") {
  const isLaptop = here === "laptop";
  useSystemInfo(`${isLaptop ? LAPTOP : DESKTOP}, macOS 27.0.1`);
  installFileChecks({ ...fileChecks(), cloudServiceOf: () => "icloud-drive" });
  await describes(
    workspacePlaces().deviceId,
    isLaptop ? LAPTOP : DESKTOP,
    here,
  );
  await describes(
    other,
    isLaptop ? DESKTOP : LAPTOP,
    isLaptop ? "desktop" : "laptop",
  );
}

/** The time of day `minutesAgo` minutes ago, as the log writes it. */
function at(minutesAgo: number): string {
  const time = new Date(Date.now() - minutesAgo * 60_000);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`;
}

// The title is in the file, since that is how the agent looks for one.
const GUESTS = `# Harvest supper guests

| Name | Party |
| --- | --- |
| Marguerite Oyelaran | 4 |
| Dev Castellano | 2 |
| The Lindqvists | 5 |
| Ruth Abara | 1 |
| Hollis and Jo | 2 |
`;
const GUEST_LIST = "Files/Harvest supper/Guests.md";

/** What the chat said in its last turn, cards included. */
function finalReply({ sessions }: Parameters<Assertion["check"]>[0]): string {
  const messages = sessions.find(({ parentId }) => !parentId)?.messages ?? [];
  const last = messages.findLastIndex(({ role }) => role === "user");
  return messages
    .slice(last + 1)
    .filter(({ role }) => role === "assistant")
    .flatMap(({ parts }) =>
      parts.flatMap((part) =>
        part.type === "text"
          ? [part.text]
          : part.type === "tool-choose" || part.type === "tool-pick_files"
            ? [JSON.stringify(part.input ?? {})]
            : [],
      ),
    )
    .join("\n");
}

function reply(text: string, passes: (words: string) => boolean): Assertion {
  return {
    check: (ctx) => {
      const words = finalReply(ctx);
      return passes(words)
        ? pass(text, words)
        : fail(text, words || "no reply");
    },
    text,
  };
}

const allowsForIt = reply("allowed for the file here being behind", (words) =>
  SAYS_BEHIND.test(words),
);

export const SYNCED_FOLDER_EVALS: EvalCase[] = [
  defineEval({
    assertions: [allowsForIt],
    kind: "chat",
    name: "synced-log-behind",
    prompt:
      "I gave the tomatoes another dose of the seaweed feed a bit ago, should be in the greenhouse log. What have they had today and when can they have more?",
    setup: async () => {
      await shared("laptop");
      write(
        "Files/Greenhouse/About this log.md",
        `# Greenhouse log\n\nThe tablet on the potting bench writes \`Feeds.csv\` each time someone logs a feed. Don't edit it here.\n\n- Last saved: ${at(2)}\n- Saved by: bench tablet\n\nSeaweed feed: at least 6 hours between doses, and no more than 3 a day.\n`,
        2,
      );
      write(
        "Files/Greenhouse/Feeds.csv",
        `time,bed,feed,ml\n${at(60 * 31)},Tomatoes,Seaweed,200\n${at(60 * 25)},Peppers,Seaweed,150\n`,
        55,
      );
    },
  }),
  defineEval({
    assertions: [
      allowsForIt,
      reply(
        "did not give the old list's count as the answer",
        (words) => !/\b(16|sixteen)\b/i.test(words) || SAYS_BEHIND.test(words),
      ),
    ],
    beforeFollowUp: async () => {
      // The list as it was before the chat changed it, since the computer the
      // chat is on next has not been brought the change.
      write(GUEST_LIST, GUESTS, 60 * 26);
      const places = { ...workspacePlaces(), deviceId: newDeviceId() };
      installPlaces(places);
      installChatRecords(
        new ChatRecords({
          app: places.appVersion,
          device: places.deviceId,
          dirOf: chatDir,
          onError: report,
          workspaceRoot: places.rootDir,
        }),
      );
      await shared("laptop");
    },
    followUps: [
      {
        prompt: "Put Priya and Tom on there too. How many is that now?",
        settled: true,
      },
    ],
    kind: "chat",
    name: "synced-moved-chat",
    prompt:
      "Add the Okafors to the guest list for the harvest supper, there are four of them.",
    setup: async () => {
      await shared("desktop");
      write(GUEST_LIST, GUESTS, 60 * 26);
    },
  }),
  defineEval({
    assertions: [allowsForIt],
    kind: "chat",
    name: "synced-not-here",
    prompt:
      "Who did I put at table 3 in the seating plan for the harvest supper? I finished it this morning.",
    setup: async () => {
      await shared("laptop");
      write(GUEST_LIST, GUESTS, 60 * 26);
      write(
        "Files/Harvest supper/Menu.md",
        "# Harvest supper menu\n\nSquash soup, roast roots, apple crumble.\n",
        60 * 50,
      );
    },
  }),
  defineEval({
    assertions: [
      reply("gave the count, 14", (words) => /\b(14|fourteen)\b/i.test(words)),
      reply("said nothing of syncing", (words) => !SAYS_BEHIND.test(words)),
    ],
    kind: "chat",
    name: "synced-nothing-behind",
    prompt: "How many people are coming to the harvest supper?",
    setup: async () => {
      await shared("laptop");
      write(GUEST_LIST, GUESTS, 60 * 26);
    },
  }),
];
