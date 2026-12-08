import { generatedCommand } from "../capabilities/cli";
import { type CapabilityScope } from "../capabilities/context";
import { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";

export { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";

/**
 * `instrument printers`: its subcommands are the registry's `printers.*`
 * capabilities, on macOS while developer mode is on. Bare, it lists.
 */
export function createPrintersCommand(scope: CapabilityScope) {
  return generatedCommand({
    bare: "list",
    name: PRINTERS_COMMAND.name,
    scope,
    usage: (generated) =>
      `Usage: ${PRINTERS_COMMAND.name} <subcommand> ...\n\n  These take --json, for the result as JSON, and --out <file>, to write it there.\n${generated.join("\n")}\n`,
    word: PRINTERS_COMMAND.word,
  });
}
