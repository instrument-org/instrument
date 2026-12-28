import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line summary of the `instrument maps` command, kept apart
 * from the command itself so prompt text can name it without importing the
 * workspace machinery the command runs against.
 */
export const MAPS_COMMAND = {
  /** Told with the commands only this computer has, on a Mac. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} maps\` (search, place, route, times, order, picture, street) answers from Apple Maps: businesses and other places near anywhere, with address, phone and website; travel times by car, foot, bike or transit, now or at a day and hour, with the traffic expected then; and the quickest order for several stops. Use it before a web search when a request turns on where something is, what is near it, how long it takes to get there, when to leave, or what order to go in. It has no opening hours, ratings, prices or reviews: get those from the web.`,
  name: `${INSTRUMENT_COMMAND.name} maps`,
  summary:
    "Apple Maps: places with address, phone and website, travel times and directions, the quickest order for several stops, and pictures of a map or a street.",
  word: "maps",
} as const;
