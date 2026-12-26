import { QUESTION_COMMAND } from "../../model-text/commands/question-command";
import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";

/**
 * `instrument question`: its subcommands are the registry's `question.*`
 * capabilities, which are the chat's. Bare, it says how it is used.
 */
export function createQuestionCommand(scope: CapabilityScope) {
  return generatedCommand({
    name: QUESTION_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${QUESTION_COMMAND.name} <subcommand> ...\n${generated.join("\n")}\n`,
    word: QUESTION_COMMAND.word,
  });
}
