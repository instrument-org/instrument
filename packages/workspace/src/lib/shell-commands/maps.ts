import { MAPS_COMMAND } from "../../model-text/commands/maps-command";
import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";

/**
 * `instrument maps`: its subcommands are the registry's `maps.*`
 * capabilities, on a Mac whose build carries the helper.
 */
export function createMapsCommand(scope: CapabilityScope) {
  return generatedCommand({
    name: MAPS_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${MAPS_COMMAND.name} <subcommand> ...

  A <place> is an address, a name with its city ("BookPeople, Austin"), a town, coordinates (41.8781,-87.6298), or the id another answer gave. A name alone can land in another city, so check the address that comes back. Maps doesn't know where the user is.
  A time is 2026-10-06T14:30, in the place's own time zone. Without one, a trip is timed for leaving now, so give the day and hour the user named.
  Maps has no opening hours, ratings, prices or reviews. Never say a place is open from an answer here.
  To link the user to a place: https://maps.apple.com/place?place-id=<id>
  Apple answers about 50 lookups a minute; past that a command waits up to a minute for the rest.
  These take --json, for the result as JSON, and --out <file>, to write it there.

${generated.join("\n")}
`,
    word: MAPS_COMMAND.word,
  });
}
