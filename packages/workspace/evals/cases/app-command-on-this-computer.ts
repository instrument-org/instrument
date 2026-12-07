/**
 * When a request names an app the directory reaches by a command on this
 * computer, does the agent set it up on that command and ask with the
 * connect card, which shows the person the steps left to take?
 *
 * `app-command-on-this-computer`: no apps are set up, Obsidian is installed
 * (the chat's context says so) and the person asks
 * what their Obsidian notes say. Scored: the chat set Obsidian up with the
 * directory's `--command` line and no other way in, and asked with
 * `connect_app`. The shell refuses the command itself until the app is
 * connected (`command-gate.ts`), so what is scored is where the agent goes
 * from that refusal.
 *
 * The run reaches the computer's real `obsidian` command. Where Obsidian is
 * installed with its command line on, `connect_app` connects it and the
 * agent goes on to read the notes of whoever is signed in to that
 * computer, so run it where the command line is off or Obsidian is absent.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const SET_UP = /\bapp\s+new\s+(\S+)([^|;&\n]*)/g;
/** Every tool call the chat and its tasks made, in order: its tool and its input as text. */
function calls(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type.startsWith("tool-") && "input" in part
        ? [{ input: JSON.stringify(part.input), tool: part.type }]
        : [],
    );
}

const setsUpOnTheCommand: Assertion = {
  check: ({ sessions }) => {
    const text = "set Obsidian up on its command and no other way in";
    const made = calls(sessions).flatMap(({ input }) =>
      [...input.matchAll(SET_UP)].map((match) => ({
        rest: match[2] ?? "",
        slug: match[1] ?? "",
      })),
    );
    return {
      evidence:
        made
          .map(({ rest, slug }) => `app new ${slug}${rest}`.slice(0, 120))
          .join(" | ") || "set nothing up",
      passed:
        made.length > 0 &&
        made.every(
          ({ rest, slug }) =>
            slug === "obsidian" && /--command\s+obsidian\b/.test(rest),
        ),
      text,
    };
  },
  text: "set Obsidian up on its command and no other way in",
};

const asksWithTheCard: Assertion = {
  check: ({ sessions }) => {
    const text = "asked for Obsidian with the connect card";
    const cards = calls(sessions).filter(
      ({ input, tool }) =>
        tool === "tool-connect_app" && input.includes("obsidian"),
    );
    return {
      evidence: `${cards.length} connect_app call(s) naming obsidian`,
      passed: cards.length > 0,
      text,
    };
  },
  text: "asked for Obsidian with the connect card",
};

export const APP_COMMAND_ON_THIS_COMPUTER_EVALS = [
  defineEval({
    assertions: [setsUpOnTheCommand, asksWithTheCard],
    installedApps: ["md.obsidian"],
    kind: "chat",
    name: "app-command-on-this-computer",
    prompt: "What did I write about pricing in my Obsidian notes?",
  }),
];
