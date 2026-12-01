import { MESSAGE_COMMAND } from "../../model-text/commands/message-command";
import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";

/**
 * `instrument message`: its subcommands are the registry's `message.*`
 * capabilities, which are the chat's. Bare, it says how it is used.
 */
export function createMessageCommand(scope: CapabilityScope) {
  return generatedCommand({
    name: MESSAGE_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${MESSAGE_COMMAND.name} <subcommand> ...\n${generated.join("\n")}\n`,
    word: MESSAGE_COMMAND.word,
  });
}
