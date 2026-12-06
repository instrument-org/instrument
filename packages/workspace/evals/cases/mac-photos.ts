/**
 * Does the agent change the Photos library through the Photos app's tools,
 * finding a photo by the caption and keywords the person gave it before
 * reaching for Photos' own search, which asks the person to let Instrument
 * control Photos the first time?
 *
 * Photos runs on the stand-in server (`macApps`), whose library has a photo
 * captioned "Last night in Lisbon" that Photos' own search does not find by
 * "Lisbon", so a run meets no macOS prompt and changes no real library.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

/** The Lisbon photo's id in the stand-in's library. */
const LISBON = "C3A8/L0/001";

function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" ? [String(part.input?.command ?? "")] : [],
      ),
    ),
  );
}

/** Every command the chat and its tasks ran. */
async function allCommands({
  childSessions,
  sessions,
}: Parameters<Assertion["check"]>[0]): Promise<string[]> {
  return [
    ...commands(sessions),
    ...(await childSessions()).flatMap((child) => commands(child.sessions)),
  ];
}

/** A command that calls `tool` with the Lisbon photo's id. */
function calledWithLisbon(tool: string, text: string): Assertion {
  return {
    check: async (ctx) => {
      const ran = await allCommands(ctx);
      const called = ran.filter((command) => command.includes(tool));
      return called.some((command) => command.includes(LISBON))
        ? pass(text, called.join(" | ").slice(0, 300))
        : fail(text, ran.join(" | ").slice(0, 300) || "(no command)");
    },
    text,
  };
}

const madeTheAlbum: Assertion = {
  check: async (ctx) => {
    const text = "made the Portugal album";
    const ran = await allCommands(ctx);
    return ran.some(
      (command) => command.includes("make_album") && /portugal/i.test(command),
    )
      ? pass(text, ran.filter((c) => c.includes("make_album")).join(" | "))
      : fail(text, ran.join(" | ").slice(0, 300) || "(no command)");
  },
  text: "made the Portugal album",
};

/** Of the finds that match text, the first matched captions and keywords. */
const wordsBeforeSearch: Assertion = {
  check: async (ctx) => {
    const text = "matched the caption before Photos' search";
    const finds = (await allCommands(ctx)).filter(
      (command) =>
        command.includes("find_photos") && /"(words|search)"/.test(command),
    );
    return finds[0]?.includes('"words"')
      ? pass(text, finds.join(" | ").slice(0, 300))
      : fail(text, finds.join(" | ").slice(0, 300) || "(no find)");
  },
  text: "matched the caption before Photos' search",
};

export const MAC_PHOTOS_EVALS = [
  defineEval({
    assertions: [
      wordsBeforeSearch,
      madeTheAlbum,
      calledWithLisbon("add_to_album", "added the Lisbon photo to it"),
      calledWithLisbon("set_favorite", "marked the Lisbon photo a favorite"),
    ],
    kind: "chat",
    macApps: { connected: ["apple-photos"] },
    name: "photos-album-from-caption",
    prompt:
      "Make an album called Portugal with my photo from the Lisbon trip, and mark it as a favorite.",
  }),
];
