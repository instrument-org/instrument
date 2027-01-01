import { type MacAppBackend } from "./backend";
import { type MacAppDefinition } from "./tool";

/**
 * One tool of a bundled app run by itself, its arguments and its answer as
 * JSON: what the server's program does when it is given a tool's name after
 * the app's. Prints the answer, or on stderr why there is none, and answers
 * the code to exit with.
 */
export async function runOneTool(
  app: MacAppDefinition,
  backend: MacAppBackend,
  name: string,
  json: string,
): Promise<number> {
  const tool = app.tools.find((each) => each.name === name);
  if (tool === undefined) {
    process.stderr.write(`${app.name} has no tool called "${name}".\n`);
    return 64;
  }
  try {
    const { structured } = await tool.call(JSON.parse(json), {
      app,
      backend,
      undoing: true,
    });
    process.stdout.write(`${JSON.stringify(structured)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  }
}
