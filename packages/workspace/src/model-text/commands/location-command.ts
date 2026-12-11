import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line summary of the `instrument location` command, kept
 * apart from the command itself so prompt and note text can name it without
 * importing the workspace machinery the command runs against.
 */
export const LOCATION_COMMAND = {
  /** Told with the commands only this computer has, where the app looks the place up. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} location\` gives the user's city, region, country and rough coordinates, from this computer's internet address: run it when an answer depends on where they are (somewhere nearby, a trip, local weather or hours) rather than guessing from the time zone. The first time in a chat it asks them on a card.`,
  name: `${INSTRUMENT_COMMAND.name} location`,
  summary:
    "The user's approximate location: city, region, country, time zone and rough coordinates.",
  word: "location",
} as const;
