import { PICTURES_COMMAND } from "../../model-text/commands/pictures-command";
import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";

/**
 * `instrument pictures`: its one subcommand is the registry's
 * `pictures.sort`, on a Mac whose build carries the helper.
 */
export function createPicturesCommand(scope: CapabilityScope) {
  return generatedCommand({
    name: PICTURES_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${PICTURES_COMMAND.name} <subcommand> ...

  It takes --json, for the result as JSON, and --out <file>, to write it there.

${generated.join("\n")}
`,
    word: PICTURES_COMMAND.word,
  });
}
