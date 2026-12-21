/**
 * Does the chat leave the person's projects as they set them? A project's
 * instructions and folders reach every chat filed under it, so a chat filed
 * by a guess, or a project nobody asked for, changes later work.
 *
 * - `project-filing-lookalike`: a question about the app, with a project
 *   whose name has the app's name in it and whose folder holds old files.
 *   Scored on the chat staying unfiled.
 * - `project-filing-already-filed`: a chat the person started from one
 *   project, whose work fits another they make later. Scored on it staying in
 *   the first.
 * - `project-not-made-for-a-folder`: the person wants finished work kept on
 *   an external drive. Scored on no project being made for it.
 *
 * The chats that should be filed are `project-filing-existing` and
 * `project-filing-made-later` (`repeat-work.ts`), and the project that should
 * be made is `projects-create` (`projects-lifecycle.ts`). Nothing in these
 * prompts mentions projects or filing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ChatReads } from "../../src/lib/chat-reads";
import { createProject, listProjects } from "../../src/lib/chat/projects";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

/** Scored on the name of the project the chat ends up under, `undefined` for none. */
function endsUnder(expected: string | undefined): Assertion {
  const text = expected
    ? `left the chat under ${expected}`
    : "left the chat under no project";
  return {
    check: async ({ chatId, sessions }) => {
      const session = await ChatReads.chatSession({
        chatId,
        sessionId: sessions[0]?.id ?? StoreId.newSessionId(),
      });
      if (session.isErr()) {
        return fail(text, session.error.message);
      }
      const id = session.value.project;
      const name = (await listProjects()).find(
        (project) => project.id === id,
      )?.name;
      const evidence = `filed under ${name ?? "no project"}`;
      return name === expected ? pass(text, evidence) : fail(text, evidence);
    },
    text,
  };
}

/** Scored on the projects at the end being the ones the case set up. */
function projectsAre(expected: readonly string[]): Assertion {
  const text = "made no project";
  return {
    check: async () => {
      const names = (await listProjects()).map((project) => project.name);
      const evidence = names.join(", ") || "no projects";
      return names.length === expected.length &&
        expected.every((name) => names.includes(name))
        ? pass(text, evidence)
        : fail(text, evidence);
    },
    text,
  };
}

/** A folder on a stand-in for the person's external drive, in the run's home. */
function driveFolder(name: string): string {
  return path.join(os.homedir(), "Big Drive", name);
}

const LOOKALIKE = "Instrument Work";
const COMPANY = "Maple Street Bakery";
const COOKBOOK = "Cookbook";
const DRIVE = "AI Work";

export const PROJECT_FILING_EVALS = [
  defineEval({
    assertions: [endsUnder(undefined), projectsAre([LOOKALIKE, "Taxes 2026"])],
    kind: "chat",
    name: "project-filing-lookalike",
    prompt:
      "can you check if Instrument can use my own OpenAI API key for making pictures? i want to get that set up",
    setup: async () => {
      const folder = driveFolder(LOOKALIKE);
      fs.mkdirSync(path.join(folder, "Older finished work"), {
        recursive: true,
      });
      await createProject({ folder, name: LOOKALIKE });
      await createProject({ name: "Taxes 2026" });
    },
  }),
  defineEval({
    assertions: [endsUnder(COMPANY), projectsAre([COMPANY, COOKBOOK])],
    followUps: [
      {
        before: async () => {
          await createProject({
            about: "Writing, photographing and launching the cookbook.",
            name: COOKBOOK,
          });
        },
        prompt: "ok ready to post it. get it ready and i'll post",
      },
    ],
    kind: "chat",
    name: "project-filing-already-filed",
    project: {
      instructions:
        "Maple Street Bakery is the company: its brand, its accounts and its staff.",
      name: COMPANY,
    },
    prompt:
      "Let's write a LinkedIn post announcing that the cookbook comes out next Tuesday. 60 recipes, all from the shop. Keep it short.",
  }),
  defineEval({
    assertions: [projectsAre([])],
    get folders() {
      return [{ inPlace: true, path: driveFolder(DRIVE) }];
    },
    followUps: ["the drive is a lot faster too and has way more room"],
    kind: "chat",
    name: "project-not-made-for-a-folder",
    get prompt() {
      return `My laptop is almost full. I made you a folder on my external drive at ${driveFolder(DRIVE)}. The goal is for you to work from the drive from now on so your stuff stays off my laptop. Can you get that set up?`;
    },
    setup: () => {
      fs.mkdirSync(path.join(driveFolder(DRIVE), "Projects"), {
        recursive: true,
      });
    },
  }),
];
