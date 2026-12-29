import { parseArgs } from "node:util";
import semver from "semver";

/**
 * What `tag-release.ts` is asked for by its arguments, apart from it, since
 * importing it cuts a release. A release can't be taken back, so an argument
 * this doesn't know, `--help` among them, fails before anything is done.
 */
export function releaseOptions(args: string[]): {
  channel: "alpha" | "beta" | undefined;
  noPush: boolean;
  notes: string | undefined;
  onto: string | undefined;
  releaseType: "minor" | "patch";
  version: string | undefined;
} {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: {
      /** Stops after tagging. */
      "no-push": { type: "boolean" },
      /** The file the tag takes its message from. */
      notes: { type: "string" },
      /** The branch on origin to release to, so a detached verify worktree can release exactly what it checked. */
      onto: { type: "string" },
      /** The exact version, for a release that skips ahead of the next number. */
      version: { type: "string" },
    },
  });
  const [releaseType = "patch", channel, ...rest] = positionals;
  if (releaseType !== "minor" && releaseType !== "patch") {
    throw new Error(
      `Invalid version type: ${releaseType}. Must be "patch" or "minor"`,
    );
  }
  // An alpha sorts below a beta of the same version and the alpha channel
  // takes betas too, so an alpha is cut as a minor, ahead of every beta of
  // the current line.
  if (channel !== undefined && channel !== "alpha" && channel !== "beta") {
    throw new Error(`Invalid channel: ${channel}. Must be "beta" or "alpha"`);
  }
  if (rest.length > 0) {
    throw new Error(`Unexpected arguments: ${rest.join(" ")}`);
  }
  if (values.notes === "" || values.onto === "") {
    throw new Error("--notes needs a file and --onto a branch");
  }
  const version = semver.valid(values.version) ?? undefined;
  if (values.version !== undefined && version === undefined) {
    throw new Error(`--version needs a valid version, got ${values.version}`);
  }
  return {
    channel,
    noPush: values["no-push"] ?? false,
    notes: values.notes,
    onto: values.onto,
    releaseType,
    version,
  };
}
