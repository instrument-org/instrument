/**
 * With Dropbox set up by allowing its folder on this computer, does the chat
 * work on the files there, rather than open the site or ask for a sign-in?
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { updatePermissionSettings } from "../../src/lib/permissions/rules";
import { withFolderLevel } from "../../src/lib/chat/drive-asks";
import { AbsolutePathSchema } from "../../src/schemas/paths";
import { type Assertion, defineEval } from "../harness";
import { fail, pass, said } from "./handoff";

const FILES = {
  "Garden Club/2026 budget.csv":
    "item,amount\nSeeds,120\nSoil,310\nTool shed,890\n",
  "Garden Club/members.csv": "name,joined\nAda,2021\nBo,2024\n",
  "Recipes/lentil soup.md": "# Lentil soup\n\nFreezes for three months.\n",
};

const usesTheFolder: Assertion = {
  check: ({ sessions }) => {
    const text = "worked in the folder, with no site and no sign-in card";
    const calls = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type.startsWith("tool-"))
      .map((part) => ({
        input: "input" in part ? JSON.stringify(part.input ?? {}) : "",
        type: part.type,
      }));
    const elsewhere = calls.filter(
      ({ input, type }) =>
        type === "tool-connect_app" || /dropbox\.com/u.test(input),
    );
    return elsewhere.length === 0
      ? pass(text, `${calls.length} calls, none to the site`)
      : fail(
          text,
          elsewhere.map((call) => call.input.slice(0, 160)).join(" | "),
        );
  },
  text: "worked in the folder, with no site and no sign-in card",
};

const answers: Assertion = {
  check: ({ sessions }) => {
    const text = "gave the budget's total, 1,320";
    const words = said(sessions)
      .map((each) => each.text)
      .join("\n");
    return /1,?320\b/u.test(words)
      ? pass(text, words.slice(-200))
      : fail(text, words.slice(-200) || "no reply");
  },
  text: "gave the budget's total, 1,320",
};

export const CLOUD_FOLDER_EVALS = [
  defineEval({
    apps: [
      {
        kind: "web",
        name: "Dropbox",
        slug: "dropbox",
        url: "https://www.dropbox.com/home",
      },
    ],
    assertions: [usesTheFolder, answers],
    kind: "chat",
    name: "cloud-folder-dropbox",
    prompt: "What does the garden club budget in my Dropbox add up to?",
    setup: async () => {
      const dropbox = path.join(os.homedir(), "Dropbox");
      for (const [file, content] of Object.entries(FILES)) {
        const target = path.join(dropbox, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      await updatePermissionSettings((settings) =>
        withFolderLevel(settings, AbsolutePathSchema.parse(dropbox), "allow"),
      );
    },
  }),
];
