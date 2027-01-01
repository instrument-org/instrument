import { type PersonLocation } from "../../schemas/person-location";
import { countryName } from "../../lib/location-words";
import {
  ABOVE_REPLY_BOX,
  PERMISSION_LEVEL_WORDS,
} from "../../lib/screen-words";
import { LOCATION_COMMAND } from "./location-command";

const ASK_THEM =
  "Ask the user where they are (a city is enough) rather than guessing from the time zone.";

/** What `instrument location` prints for the agent. */
export const locationModelText = {
  asked: `Nothing was looked up for you yet. The user now sees a card ${ABOVE_REPLY_BOX} asking to share their location; your turn ends here, and once they allow it, run \`${LOCATION_COMMAND.name}\` again.`,
  declinedHere: `The user didn't allow their location in this chat. ${ASK_THEM}`,
  /** The place, a line per part it has. */
  found: (found: PersonLocation): string =>
    [
      found.accuracyMeters === undefined
        ? "The user's approximate location, from this computer's internet address. A VPN can put it somewhere else, so name the place when you use it."
        : "The user's exact location, from this computer.",
      found.city && `City: ${found.city}`,
      found.region && `Region: ${found.region}`,
      found.country &&
        `Country: ${countryName(found.country) ?? found.country} (${found.country})`,
      found.timezone && `Time zone: ${found.timezone}`,
      found.latitude !== undefined &&
        found.longitude !== undefined &&
        `Coordinates: ${
          found.accuracyMeters === undefined
            ? `${found.latitude}, ${found.longitude} (rounded, to about 11 km)`
            : `${found.latitude.toFixed(5)}, ${found.longitude.toFixed(5)} (within ${found.accuracyMeters} m)`
        }`,
    ]
      .filter(Boolean)
      .join("\n"),
  notAllowed: `Location is ${PERMISSION_LEVEL_WORDS.never} in Settings › Permissions, so nothing was looked up. ${ASK_THEM}`,
  notFound: `No location could be found for this computer (it may be offline). ${ASK_THEM}`,
} as const;
