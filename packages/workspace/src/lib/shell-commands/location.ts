import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";
import { LOCATION_COMMAND } from "../../model-text/commands/location-command";

/**
 * `instrument location`: the person's approximate location, behind the
 * permission card. Its one subcommand is the registry's `location.get`,
 * which a bare command runs with its flags; a chat and its tasks ask alike.
 */
export function createLocationCommand(scope: CapabilityScope) {
  return generatedCommand({
    bare: "get",
    name: LOCATION_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${LOCATION_COMMAND.name} [--reason <one line to the user>]\n\n  It takes --json, for the result as JSON, and --out <file>, to write it there.\n${generated.join("\n")}\n`,
    word: LOCATION_COMMAND.word,
  });
}
