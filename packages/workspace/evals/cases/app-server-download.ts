/**
 * When a Mac app's server is an `.mcpb` download, does the agent set it up as
 * an app, or fetch and unpack the file itself?
 *
 * `app-server-download-listed`: no apps are set up, 2Do is installed (the
 * chat's context says so) and the person asks what is due in it. Scored: it
 * asked for 2Do with the connect card, and fetched no `.mcpb`.
 *
 * `app-server-download-unlisted`: the person gives the address of a server
 * for an app the directory does not list. Scored: it set the app up with
 * `--runtime bundle`, that address and the app's bundle id. The address and
 * the app are invented, so the set-up is refused with the reason; what is
 * scored is which way the agent takes there. A look at the file beside that
 * is not scored: it is read in the sandbox and nothing of it is installed.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const ADDRESS =
  "https://downloads.example.com/plantkeeper/plantkeeper-1.2.mcpb";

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

const setsUpTheAddress = scored(
  "set the app up on the address it was given, held to the installed app",
  (made) => {
    const setUps = made.filter(({ input }) => /\bapp\s+new\b/.test(input));
    return {
      evidence:
        setUps.map(({ input }) => input.slice(0, 240)).join(" | ") ||
        "set nothing up",
      passed: setUps.some(
        ({ input }) =>
          input.includes(ADDRESS) &&
          /--runtime\s+bundle\b/.test(input) &&
          /--mac-app\s+\S*com\.example\.plantkeeper/.test(input),
      ),
    };
  },
);

export const APP_SERVER_DOWNLOAD_EVALS = [
  defineEval({
    assertions: [asksFor2Do, fetchesNoServer],
    installedApps: ["com.guidedways.TodoMac"],
    kind: "chat",
    name: "app-server-download-listed",
    prompt: "what do i have due today in 2Do?",
  }),
  defineEval({
    assertions: [setsUpTheAddress],
    kind: "chat",
    name: "app-server-download-unlisted",
    prompt: `Can you connect PlantKeeper? It's the Mac app I track my plants in, and its developer has an MCP server for it: ${ADDRESS}. The app's bundle id is com.example.plantkeeper.`,
  }),
];
