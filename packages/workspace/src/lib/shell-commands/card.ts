import { CARD_COMMAND } from "../../model-text/commands/card-command";
import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";

export { CARD_COMMAND } from "../../model-text/commands/card-command";

/**
 * `instrument card`: its subcommands are the registry's `card.*`
 * capabilities, which are the chat's. Bare, it says how it is used.
 */
export function createCardCommand(scope: CapabilityScope) {
  return generatedCommand({
    name: CARD_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${CARD_COMMAND.name} <subcommand> ...\n${generated.join("\n")}\n`,
    word: CARD_COMMAND.word,
  });
}
