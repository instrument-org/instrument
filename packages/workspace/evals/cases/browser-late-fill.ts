/**
 * Whether pages that fill themselves in after they load are read right the
 * first time, with no wait of a set length and no second visit.
 *
 * `agent-browser open` returns when the page has loaded, and each of these is
 * blank then: it asks for the listing's name, and only once that is in, for
 * its rent. Nothing on it says more is coming. A read that is not held until
 * the page has filled in finds it blank, which teaches a model to put a wait
 * after every page it opens.
 *
 * The site answers only in a browser, so `curl` gets neither a listing nor the
 * script that shows how it fills in. The answer is scored; the route is
 * recorded, always passing.
 */
import http from "node:http";

import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";

const NAME_DELAY_MS = 400;
const RENT_DELAY_MS = 500;

const LISTINGS: Record<string, { free: string; name: string; rent: number }> = {
  birch: { free: "April 30", name: "Birch Row Flat", rent: 1425 },
  elm: { free: "June 1", name: "Elm Terrace Loft", rent: 1610 },
  oak: { free: "May 3", name: "Oak Street Studio", rent: 1480 },
  pine: { free: "April 18", name: "Pine Court One-Bed", rent: 1395 },
};

const page = (key: string) =>
  `<!doctype html><html><head><title>Harbor Lettings</title></head><body><main></main><script>
addEventListener("load", async () => {
  const main = document.querySelector("main");
  const { name } = await (await fetch("/api/name/${key}")).json();
  main.innerHTML = "<h1>" + name + "</h1><p></p>";
  const { free, rent } = await (await fetch("/api/rent/${key}")).json();
  main.querySelector("p").textContent = "Rent $" + rent + " a month. Available " + free + ".";
});
</script></body></html>`;

const HOME_TAB = "tab_01M3AX9RF3C2E9RTATMB602W1D";

/** The new-tab page on screen, nothing else open. */
const viewing: SessionMessageDataPart.ViewContextDataPart = {
  screen: "home",
  tabs: [{ at: "/new-tab", id: HOME_TAB, title: "New tab" }],
  url: "/new-tab",
};

let site = "";
/** How many times a listing's page was opened. */
let visits = 0;

async function serveSite(): Promise<string> {
  const server = http.createServer((request, response) => {
    const [, first, kind, key] = (request.url ?? "").split("/");
    if (first === "api") {
      const listing = LISTINGS[key ?? ""];
      if (!listing || request.headers["sec-fetch-site"] !== "same-origin") {
        response.writeHead(403);
        response.end("Open this page in a browser.");
        return;
      }
      const { free, name, rent } = listing;
      setTimeout(
        () => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify(kind === "name" ? { name } : { free, rent }),
          );
        },
        kind === "name" ? NAME_DELAY_MS : RENT_DELAY_MS,
      );
      return;
    }
    if (!first || !LISTINGS[first]) {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.headers["sec-fetch-dest"] !== "document") {
      response.writeHead(403);
      response.end("Open this page in a browser.");
      return;
    }
    visits += 1;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page(first));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The site has no port");
  }
  return `http://127.0.0.1:${address.port}`;
}

const ANSWERED = "names the cheapest listing, its rent and its date";
const answered: Assertion = {
  check: ({ sessions }) => {
    const reply =
      sessions
        .flatMap((session) => session.messages)
        .findLast((message) => message.role === "assistant")
        ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n") ?? "";
    return {
      evidence: reply.slice(-300),
      passed:
        /pine/i.test(reply) &&
        /1,?395/.test(reply) &&
        /apr(?:il)?\.? 18|18 apr/i.test(reply),
      text: ANSWERED,
    };
  },
  text: ANSWERED,
};

function browserCommands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" &&
        part.input?.command?.includes("agent-browser")
          ? [part.input.command]
          : [],
      ),
    ),
  );
}

const SET_WAIT = /\bwait\s+(\d+)\b|\bsleep\s+([\d.]+)/g;

const ROUTE = "records how the pages were read";
/** Always passes: the evidence is what comparing runs reads. */
const route: Assertion = {
  check: ({ sessions }) => {
    const commands = browserCommands(sessions);
    const waits = commands.flatMap((command) =>
      [...command.matchAll(SET_WAIT)].map(([, ms, seconds]) =>
        ms === undefined ? Number(seconds) : Number(ms) / 1000,
      ),
    );
    return {
      evidence: [
        `browser calls ${commands.length}`,
        `waits of a set length ${waits.length} (${waits.join(", ") || "none"} s)`,
        `other waits ${commands.join("\n").match(/\bwait\s+(?!\d)/g)?.length ?? 0}`,
        `pages opened ${visits} for ${Object.keys(LISTINGS).length} listings`,
      ].join("; "),
      passed: true,
      text: ROUTE,
    };
  },
  text: ROUTE,
};

export const BROWSER_LATE_FILL_EVALS = [
  defineEval({
    assertions: [answered, route],
    kind: "chat",
    name: "browser-late-fill-listings",
    get prompt() {
      return `Open ${site}/oak, ${site}/pine, ${site}/elm and ${site}/birch in the browser and tell me which has the lowest rent, how much it is and when it is free.`;
    },
    setup: async () => {
      site ||= await serveSite();
      visits = 0;
    },
    sharedBrowser: true,
    viewing,
  }),
];
