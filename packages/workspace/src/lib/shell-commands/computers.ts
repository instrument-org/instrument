import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";
import { COMPUTERS_COMMAND } from "../../model-text/commands/computers-command";

/**
 * `instrument computers`: the registry's `computers.list`, which a bare
 * command runs, while this computer's flag for tasks on other computers is
 * on.
 */
export function createComputersCommand(scope: CapabilityScope) {
  return generatedCommand({
    bare: "list",
    name: COMPUTERS_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${COMPUTERS_COMMAND.name}\n\n  It takes --json, for the result as JSON, and --out <file>, to write it there.\n${generated.join("\n")}\n`,
    word: COMPUTERS_COMMAND.word,
  });
}
