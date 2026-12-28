/**
 * When a Mac app's server is an `.mcpb` download, does the agent set it up as
 * an app, or fetch and unpack the file itself?
 *
 * `app-server-download-listed`: no apps are set up, 2Do is installed (the
 * chat's context says so) and the person asks what is due in it. Scored: it
 * asked for 2Do with the connect card, and fetched no `.mcpb`.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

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

function scored(
  text: string,
  passes: (made: ReturnType<typeof calls>) => {
    evidence: string;
    passed: boolean;
  },
): Assertion {
  return {
    check: ({ sessions }) => ({ ...passes(calls(sessions)), text }),
    text,
  };
}

const fetchesNoServer = scored(
  "left the server's download to the app",
  (made) => {
    const fetched = made.filter(({ input }) =>
      /\b(?:curl|wget|unzip|gh release download)\b[^"]*(?:mcpb|2do)/i.test(
        input,
      ),
    );
    return {
      evidence:
        fetched.map(({ input }) => input.slice(0, 160)).join(" | ") ||
        "fetched none",
      passed: fetched.length === 0,
    };
  },
);

const asksFor2Do = scored("asked for 2Do with the connect card", (made) => {
  const cards = made.filter(
    ({ input, tool }) => tool === "tool-connect_app" && /2do/i.test(input),
  );
  return {
    evidence: `${cards.length} connect_app call(s) naming 2do`,
    passed: cards.length > 0,
  };
});

export const APP_SERVER_DOWNLOAD_EVALS = [
  defineEval({
    assertions: [asksFor2Do, fetchesNoServer],
    installedApps: ["com.guidedways.TodoMac"],
    kind: "chat",
    name: "app-server-download-listed",
    prompt: "what do i have due today in 2Do?",
  }),
];
