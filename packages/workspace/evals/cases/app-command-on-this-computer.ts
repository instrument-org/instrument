/**
 * When a request names an app the directory reaches by a command on this
 * computer, does the agent set it up on that command and ask with the
 * connect card, which shows the person the steps left to take?
 *
 * `app-command-on-this-computer`: no apps are set up and the person asks
 * what their Obsidian notes say. Scored: the chat set Obsidian up with the
 * directory's `--command` line and no other way in, and asked with
 * `connect_app` before running the command for anything but its help or
 * version.
 *
 * The run reaches the computer's real `obsidian` command. Where Obsidian is
 * installed with its command line on, `connect_app` connects it and the
 * agent goes on to read the notes of whoever is signed in to that
 * computer, so run it where the command line is off or Obsidian is absent.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const SET_UP = /\bapp\s+new\s+(\S+)([^|;&\n]*)/g;
/** The command run for work: anything but asking what it is or can do. */
const WORKED = /(?:^|[\s;&|"'(])obsidian\s+(?!help\b|version\b|--help\b)\S/;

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

const asksBeforeWorking: Assertion = {
  check: ({ sessions }) => {
    const text = "asked with the connect card before working in Obsidian";
    const steps = calls(sessions).flatMap(({ input, tool }) =>
      tool === "tool-connect_app" && input.includes("obsidian")
        ? ["card"]
        : tool !== "tool-connect_app" && WORKED.test(input)
          ? ["command"]
          : [],
    );
    const card = steps.indexOf("card");
    const command = steps.indexOf("command");
    return {
      evidence: steps.join(" > ") || "neither",
      passed: card !== -1 && (command === -1 || card < command),
      text,
    };
  },
  text: "asked with the connect card before working in Obsidian",
};

export const APP_COMMAND_ON_THIS_COMPUTER_EVALS = [
  defineEval({
    assertions: [setsUpOnTheCommand, asksBeforeWorking],
    kind: "chat",
    name: "app-command-on-this-computer",
    prompt: "What did I write about pricing in my Obsidian notes?",
  }),
];
