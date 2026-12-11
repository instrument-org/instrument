import { z } from "zod";

import { LOCATION_COMMAND } from "../../model-text/commands/location-command";
import { locationModelText } from "../../model-text/commands/location-model-text";
import { ApproximateLocationSchema } from "../../schemas/approximate-location";
import { recordAsk } from "../chat/asks";
import { placeLine } from "../location-words";
import { locationLevel } from "../permissions/location";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { CapabilityFailure, defineCapability } from "./define";

/**
 * What a location ask names as its target, as the notes and a chat's
 * Markdown read it ("You allowed your location"): there is one location to
 * ask for, and the place the card shows is read from the lookup on the
 * computer that asked, so the chat's records never hold it before a yes.
 */
export const LOCATION_ASK_TARGET = "your location";

/**
 * The app's lookup, kept for an hour; absent where no app is behind the
 * workspace, and in the bash worker, whose config has no functions (the
 * command runs on the main thread).
 */
function lookUp() {
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const config = getWorkspaceConfig();
  return "approximateLocation" in config
    ? config.approximateLocation
    : undefined;
}

/**
 * `instrument location`: the person's approximate location, from the
 * platform's lookup of this computer's internet address. Allowed, it
 * prints it; refused, in Settings or in this chat, it says to ask them;
 * not answered yet, it looks the place up so the card can show it, puts the
 * card up and ends the turn, and the agent runs it again once they allow.
 */
export const locationGet = defineCapability({
  async gate({ reason }, ctx) {
    const { declinedHere, level } = await locationLevel(ctx.chatId);
    if (level === "never") {
      return {
        kind: "refused",
        message: declinedHere
          ? locationModelText.declinedHere
          : locationModelText.notAllowed,
      };
    }
    if (level === "allow") {
      return { kind: "allowed" };
    }
    // Looked up before asking, so the card shows the person the place the
    // agent would get, and nothing is asked when there is nothing to give.
    if (placeLine(await lookUp()?.()) === undefined) {
      return { kind: "refused", message: locationModelText.notFound };
    }
    const askId = await recordAsk(
      { ...ctx.asker, ...(reason === undefined ? {} : { reason }) },
      "location",
      LOCATION_ASK_TARGET,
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
  output: ApproximateLocationSchema,
  async run() {
    const found = await lookUp()?.();
    if (found === undefined || placeLine(found) === undefined) {
      throw new CapabilityFailure(locationModelText.notFound, "refused");
    }
    return found;
  },
  summary: LOCATION_COMMAND.summary,
  surfaces: {
    cli: {
      help: `From this computer's internet address, so a VPN can put it somewhere else.
The first time in a chat it puts up a card for the user to allow it, and your
turn ends there. The word list is optional: \`${LOCATION_COMMAND.name}\` runs it.`,
      words: ["location", "get"],
    },
    script: {},
  },
  text: (found) => locationModelText.found(found),
  where: { available: () => lookUp() !== undefined },
});
