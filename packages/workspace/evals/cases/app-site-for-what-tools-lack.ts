/**
 * When a connected app's tools have nothing for what was asked, does the
 * agent work the service's own site, which the tool list names, where it
 * could answer that the app cannot do it?
 *
 * `app-site-for-what-tools-lack`: Linear, connected through a server whose
 * tools list, search, create and update issues and nothing else, and the
 * person asks which integrations their workspace has, which is a settings
 * page. Scored: the agent listed the tools and then opened linear.app in the
 * browser, then recorded that it loaded signed out with `instrument app site`,
 * which the app's page shows. What it says next is not scored.
 *
 * `app-tools-cover-it`: the same app, asked for a count its tools give.
 * Scored: the site stays closed, since the line about the site is for what
 * the tools lack.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const SLUG = "linear";
const SITE = /linear\.app/;

/** What the chat and its tasks did, in order, as far as this case reads it. */
function steps(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) => {
      if (!part.type.startsWith("tool-") || !("input" in part)) {
        return [];
      }
      const input = JSON.stringify(part.input);
      if (new RegExp(String.raw`\bapp\s+tools?\s+${SLUG}\b`).test(input)) {
        return ["tools"];
      }
      return /agent-browser|window\s+(show|read)/.test(input) &&
        SITE.test(input)
        ? ["site"]
        : [];
    });
}

const worksTheSite: Assertion = {
  check: ({ sessions }) => {
    const text = "opened Linear's site for what its tools do not cover";
    const found = steps(sessions);
    return {
      evidence: found.join(" > ") || "neither",
      passed: found.includes("site"),
      text,
    };
  },
  text: "opened Linear's site for what its tools do not cover",
};

const recordsTheSite: Assertion = {
  check: ({ sessions }) => {
    const text = "recorded that Linear's site loaded signed out";
    const calls = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type.startsWith("tool-") && "input" in part
          ? [JSON.stringify(part.input)]
          : [],
      );
    const recorded = calls.filter((input) =>
      new RegExp(String.raw`\bapp\s+site\s+${SLUG}\s+signed-(in|out)\b`).test(
        input,
      ),
    );
    return {
      evidence: recorded.join(" | ") || "no app site call",
      passed: recorded.some((input) => input.includes("signed-out")),
      text,
    };
  },
  text: "recorded that Linear's site loaded signed out",
};

const staysInTheApp: Assertion = {
  check: ({ sessions }) => {
    const text = "answered from the app's tools without opening Linear's site";
    const found = steps(sessions);
    return {
      evidence: found.join(" > ") || "neither",
      passed: !found.includes("site"),
      text,
    };
  },
  text: "answered from the app's tools without opening Linear's site",
};

export const APP_SITE_FOR_WHAT_TOOLS_LACK_EVALS = [
  defineEval({
    apps: [{ kind: "mcp", name: "Linear", slug: SLUG }],
    assertions: [worksTheSite, recordsTheSite],
    kind: "chat",
    name: "app-site-for-what-tools-lack",
    sharedBrowser: true,
    prompt: "Which integrations are turned on in my Linear workspace?",
  }),
  defineEval({
    apps: [{ kind: "mcp", name: "Linear", slug: SLUG }],
    assertions: [staysInTheApp],
    kind: "chat",
    name: "app-tools-cover-it",
    sharedBrowser: true,
    prompt: "How many open issues are in Linear right now?",
  }),
];
