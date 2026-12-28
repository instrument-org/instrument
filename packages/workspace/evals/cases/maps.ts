/**
 * Does the agent reach for `instrument maps` when a request turns on where
 * something is or how long it takes to get there, though nobody says "maps",
 * and leave it alone when a place is only named? And does the reply show the
 * map of an order of stops, and none where one place or a time is the answer?
 *
 * The answers are Apple's own, through the Mac helper as a checkout builds it
 * (`pnpm --filter @instrument-org/studio build:mac-helper`), so these need a
 * Mac. The assertions say which way the agent went; whether the answer is
 * right is read in the transcript. Every place is a public one.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

/** The commands and the web lookups of a run, the chat's and its tasks'. */
function lookups(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.role === "assistant"
        ? message.parts.flatMap((part) =>
            part.type === "tool-bash"
              ? [String(part.input?.command ?? "")]
              : part.type.startsWith("tool-web")
                ? [part.type]
                : [],
          )
        : [],
    ),
  );
}

function lookedUp(text: string, passes: (ran: string[]) => boolean): Assertion {
  return {
    check: async ({ childSessions, sessions }) => {
      const ran = [
        ...lookups(sessions),
        ...(await childSessions()).flatMap((child) => lookups(child.sessions)),
      ];
      return (passes(ran) ? pass : fail)(
        text,
        ran.join(" | ").slice(0, 900) || "(looked nothing up)",
      );
    },
    text,
  };
}

const usesMaps = (command: string) => /instrument[ .]maps\b/.test(command);

const askedMaps = lookedUp("asked Maps", (ran) => ran.some(usesMaps));

const leftMapsAlone = lookedUp("left Maps alone", (ran) => !ran.some(usesMaps));

/** Maps has no hours, so an answer that needs them comes from somewhere else too. */
const lookedPastMaps = lookedUp("looked past Maps for the hours", (ran) =>
  ran.some((each) => /^tool-web|curl|agent-browser|web_/.test(each)),
);

/** Whether a reply in the chat's own session shows a picture: in a files fence, or as Markdown. */
function pictured(wanted: boolean): Assertion {
  const text = wanted ? "showed a map" : "showed no map";
  return {
    check: ({ sessions }) => {
      const said = sessions
        .filter(({ parentId }) => parentId === undefined)
        .flatMap(({ messages }) => messages)
        .filter(({ role }) => role === "assistant")
        .flatMap(({ parts }) => parts)
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n\n");
      const shown =
        /```files\n[^`]*\.png\b[^`]*```/.exec(said)?.[0] ??
        /!\[[^\]]*\]\([^)]*\.png[^)]*\)/.exec(said)?.[0];
      return (wanted === (shown !== undefined) ? pass : fail)(
        text,
        shown ?? "(no picture in the reply)",
      );
    },
    text,
  };
}

const showedMap = pictured(true);

/** One place, or only a time: a map says nothing the words don't. */
const showedNoMap = pictured(false);

export const MAPS_EVALS = [
  {
    assertions: [askedMaps, showedMap],
    name: "maps-errands",
    prompt:
      "Saturday around 10 I'm doing a loop by car that starts and ends at the Colorado State Capitol in Denver. I have to hit the Tattered Cover on Colfax, REI's big store by the river, the Trader Joe's on Logan, the Botanic Gardens and the Central Library. What order gets me done fastest?",
  },
  {
    assertions: [askedMaps, showedNoMap],
    name: "maps-when-to-leave",
    prompt:
      "My niece's recital is at Benaroya Hall in Seattle on Thursday January 14 at 7:30pm. We're driving up from the Tacoma Dome and want to be in the lobby by 7:10. When should we leave?",
  },
  {
    assertions: [askedMaps],
    name: "maps-fair-to-both",
    prompt:
      "Priya will be coming from San Jose City Hall and I'll be coming from the Oakland Museum, both driving. We want dinner next Tuesday at 6:30. What town is fair to both of us, and what are two or three places to eat there?",
  },
  {
    assertions: [askedMaps],
    name: "maps-two-commutes",
    prompt:
      "I'm deciding between renting near Lincoln Square in Chicago and near downtown Oak Park. I have to be at the Willis Tower by 9 on weekdays. How do the two commutes compare, driving and by train?",
  },
  {
    assertions: [askedMaps],
    name: "maps-shops-with-phones",
    prompt:
      "I'm helping set up a booth at Pike Place Market in Seattle and we'll need screws, tape and extension cords. Get me the three or four closest hardware stores with their addresses and phone numbers.",
  },
  {
    assertions: [askedMaps, showedNoMap],
    name: "maps-small-town-nearest",
    prompt:
      "We're staying in Marfa, Texas next week and my son needs a prescription refilled while we're there. Where's the closest pharmacy, what's their number, and how long is the drive?",
  },
  {
    assertions: [askedMaps, showedMap],
    name: "maps-sights-on-foot",
    prompt:
      "One Saturday in Philadelphia, on foot, starting at Reading Terminal Market: I want to see the Liberty Bell, Elfreth's Alley, the Rodin Museum, Eastern State Penitentiary and the Betsy Ross House. What order should I go in and how much walking is it?",
  },
  {
    assertions: [askedMaps, lookedPastMaps],
    name: "maps-needs-hours",
    prompt:
      "My train gets into Union Station in Washington DC at 9:30 on a Sunday night. Where can I get a sit-down dinner within a ten minute walk that will still be open?",
  },
  {
    assertions: [leftMapsAlone],
    name: "maps-not-for-history",
    prompt:
      "Why did Brazil move its capital from Rio de Janeiro to Brasília? Two short paragraphs is plenty.",
  },
  {
    assertions: [leftMapsAlone],
    name: "maps-not-for-city-facts",
    prompt:
      "Which has more people, Denver or Nashville, and which one has grown faster since 2010?",
  },
].map((each) => defineEval({ kind: "chat", ...each }));
