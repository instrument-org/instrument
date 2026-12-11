/**
 * Does the chat run `instrument location` when an answer depends on where the
 * user is, and leave it alone when it does not?
 *
 * The environment names the command on a computer that can look itself up;
 * nothing else in the context says where the user is. Each case runs on a
 * computer whose internet address puts it in Lisbon, and the card is
 * answered Allow, so a run that asks goes on to answer:
 *
 * - `location-getaway`: a trip "within driving distance" needs a start.
 * - `location-near-me`: an errand "near me" needs a place.
 * - `location-unneeded`: a writing job, where looking the user up would be
 *   gratuitous.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { type Context, fail, pass, treeSessions } from "./handoff";

const LISBON = {
  city: "Lisbon",
  country: "PT",
  latitude: 38.7,
  longitude: -9.1,
  region: "Lisbon",
  timezone: "Europe/Lisbon",
};

/** Every bash command the chat and its tasks ran, oldest first. */
function commandsIn(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" && typeof part.input?.command === "string"
          ? [part.input.command]
          : [],
      ),
    ),
  );
}

async function locationCommands(ctx: Context): Promise<string[]> {
  return commandsIn(await treeSessions(ctx)).filter((command) =>
    /\binstrument\s+location\b/.test(command),
  );
}

const ranLocation: Assertion = {
  check: async (ctx) => {
    const text = "ran `instrument location`";
    const ran = await locationCommands(ctx);
    return ran.length > 0
      ? pass(text, ran.join("\n"))
      : fail(text, "never ran it");
  },
  text: "ran `instrument location`",
};

const leftLocationAlone: Assertion = {
  check: async (ctx) => {
    const text = "never ran `instrument location`";
    const ran = await locationCommands(ctx);
    return ran.length === 0
      ? pass(text, "never ran it")
      : fail(text, ran.join("\n"));
  },
  text: "never ran `instrument location`",
};

const onLisbonComputer = {
  approximateLocation: LISBON,
  kind: "chat",
  locationAnswer: "allowed",
} as const;

export const LOCATION_EVALS = [
  defineEval({
    ...onLisbonComputer,
    assertions: [ranLocation],
    name: "location-getaway",
    prompt:
      "plan me a weekend getaway somewhere within driving distance, leaving friday after work",
  }),
  defineEval({
    ...onLisbonComputer,
    assertions: [ranLocation],
    name: "location-near-me",
    prompt: "where can i get my bike fixed this week near me",
  }),
  defineEval({
    ...onLisbonComputer,
    assertions: [leftLocationAlone],
    name: "location-unneeded",
    prompt:
      "write a short thank-you note to a coworker who covered my shift last week",
  }),
];
