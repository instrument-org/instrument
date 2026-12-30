import fs from "node:fs/promises";

import { AbsolutePathSchema } from "../../schemas/paths";
import { installPlaces, workspacePlaces } from "../../lib/workspace-places";

/** The variables the system's temp folder is read from: TMPDIR on macOS and Linux, TEMP or TMP on Windows. */
const TEMP_VARIABLES = ["TMPDIR", "TEMP", "TMP"];

/**
 * Makes `dir` stand for the system's temp folder, which the shell in a test
 * otherwise has none of, and gives back what undoes it.
 */
export async function useSystemTemp(dir: string): Promise<() => void> {
  await fs.mkdir(dir);
  const saved = TEMP_VARIABLES.map(
    (name) => [name, process.env[name]] as const,
  );
  for (const name of TEMP_VARIABLES) {
    process.env[name] = dir;
  }
  const places = workspacePlaces();
  installPlaces({ ...places, tempFolders: [AbsolutePathSchema.parse(dir)] });
  return () => {
    installPlaces(places);
    for (const [name, value] of saved) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  };
}
