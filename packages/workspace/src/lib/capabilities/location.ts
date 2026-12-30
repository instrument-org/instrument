import { z } from "zod";

import { LOCATION_COMMAND } from "../../model-text/commands/location-command";
import { locationModelText } from "../../model-text/commands/location-model-text";
import { PersonLocationSchema } from "../../schemas/person-location";
import { recordAsk } from "../chat/asks";
import { placeLine } from "../location-words";
import { locationLevel } from "../permissions/location";
import { CapabilityFailure, defineCapability } from "./define";

/**
 * What a location ask names as its target, as the notes and a chat's
 * Markdown read it ("You allowed your location"): there is one location to
 * ask for, and the place the card shows is read from the lookup on the
 * computer that asked, so the chat's records never hold it before a yes.
 */
export const LOCATION_ASK_TARGET = "your location";

function refusal({ declinedHere }: { declinedHere: boolean }) {
  return {
    kind: "refused" as const,
    message: declinedHere
      ? locationModelText.declinedHere
      : locationModelText.notAllowed,
  };
}

/**
 * `instrument location`: where the person is, from this computer's own
 * position where the system lets the app have it, and otherwise from the
 * platform's lookup of its internet address. Allowed, it prints it; refused,
 * in Settings or in this chat, it says to ask them; not answered yet, or
 * answered only for an estimate where the exact position is what they would
 * share, it looks the place up so the card can show it, puts the card up and
 * ends the turn, and the agent runs it again once they allow.
 */
export const locationGet = defineCapability({
  async gate({ reason }, ctx) {
    // Whatever the source, a no is a no, met before anything is looked up.
    const estimate = await locationLevel(ctx.chatId);
    if (estimate.level === "never") {
      return refusal(estimate);
    }
    // Looked up before asking, so the card shows the person the place the
    // agent would get, and nothing is asked when there is nothing to give.
    const found = await ctx.services.personData.personLocation?.();
    if (found === undefined || placeLine(found) === undefined) {
      return { kind: "refused", message: locationModelText.notFound };
    }
    const exact =
      found.accuracyMeters !== undefined || found.canBeExact === true;
    const answered = exact
      ? await locationLevel(ctx.chatId, { exact })
      : estimate;
    if (answered.level === "never") {
      return refusal(answered);
    }
    if (answered.level === "allow") {
      return { kind: "allowed" };
    }
    const askId = await recordAsk(
      { ...ctx.asker, ...(reason === undefined ? {} : { reason }) },
      "location",
      LOCATION_ASK_TARGET,
      exact ? { exact } : undefined,
    );
    return { askId, kind: "card", message: locationModelText.asked };
  },
  input: z.object({
    reason: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "One line to the user on why you need it, shown on the card the first time: 'So I can suggest places within a few hours of you.'",
      ),
  }),
  name: "location.get",
  output: PersonLocationSchema,
  async run(_input, { services: { personData } }) {
    const found = await personData.personLocation?.();
    if (found === undefined || placeLine(found) === undefined) {
      throw new CapabilityFailure(locationModelText.notFound, "refused");
    }
    const { canBeExact: _, ...place } = found;
    return place;
  },
  summary: LOCATION_COMMAND.summary,
  surfaces: {
    cli: {
      help: `Exact where this computer can tell where it is. Otherwise an estimate from its
internet address, which a VPN can put somewhere else; the output says which.
The first time in a chat it puts up a card for the user to allow it, and your
turn ends there. The word list is optional: \`${LOCATION_COMMAND.name}\` runs it.`,
      words: ["location", "get"],
    },
    script: {},
  },
  text: (found) => locationModelText.found(found),
  where: {
    available: ({ personData }) => personData.personLocation !== undefined,
  },
});
