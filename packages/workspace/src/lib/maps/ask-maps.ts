import { execFile } from "node:child_process";
import os from "node:os";
import { type z } from "zod";

import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";

/** Long enough for the minute the helper waits out when Apple turns requests away, twice over. */
const TIMEOUT_MS = 5 * 60 * 1000;

/** The Mac helper, whose commands ask MapKit; undefined off a Mac and in a build without it. */
export function mapsHelper(): string | undefined {
  return process.platform === "darwin" && hasWorkspaceConfig()
    ? getWorkspaceConfig().macHelperBinPath
    : undefined;
}

/**
 * Flags for the helper: `--name value` for each value given, a bare `--name`
 * for `true`, a list as JSON where it names places. The helper reads any word
 * that starts with `--` as a flag, so a value that does is refused.
 */
export function mapsFlags(
  values: Record<string, boolean | number | string | string[] | undefined>,
): string[] {
  return Object.entries(values).flatMap(([name, value]) => {
    if (value === undefined || value === false) {
      return [];
    }
    if (value === true) {
      return [`--${name}`];
    }
    const text = Array.isArray(value) ? JSON.stringify(value) : String(value);
    if (text.startsWith("--")) {
      throw new Error(`${name} can't start with "--".`);
    }
    return [`--${name}`, text];
  });
}

/** One helper command's JSON answer, checked with `schema`; a failure is the sentence it wrote. */
export async function askMaps<T extends z.ZodType>(
  args: string[],
  schema: T,
  signal: AbortSignal | undefined,
): Promise<z.output<T>> {
  const helper = mapsHelper();
  if (helper === undefined) {
    throw new Error("Apple Maps is not available on this computer.");
  }
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      helper,
      args,
      { cwd: os.tmpdir(), encoding: "utf8", signal, timeout: TIMEOUT_MS },
      (error, out, stderr) => {
        if (error) {
          reject(
            new Error(
              error.killed === true && signal?.aborted !== true
                ? "Apple Maps didn't answer in five minutes. Try again with fewer places."
                : stderr.trim() || error.message,
            ),
          );
          return;
        }
        resolve(out);
      },
    );
  });
  return schema.parse(JSON.parse(stdout));
}
