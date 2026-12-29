import { execFileSync, execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { readPackage } from "read-pkg";
import semver from "semver";
import { updatePackage } from "write-package";

import { UPDATE_FEED_PUBLIC_KEYS } from "../../../packages/shared/src/constants.ts";
import { requireFeedPublicKeys } from "./sign-linux-feeds.ts";

const REGISTRY_DIR_PATH = path.join(process.cwd(), "..", "..", "registry");

function checkRegistrySubmodule() {
  try {
    console.log("Checking if registry submodule is up to date...");

    // Run in the submodule by `cwd`, never a shell `cd`, so a checkout whose
    // path has spaces works.
    execFileSync("git", ["fetch", "origin"], {
      cwd: REGISTRY_DIR_PATH,
      stdio: "pipe",
    });

    const result = execFileSync(
      "git",
      ["log", "HEAD..origin/main", "--oneline"],
      { cwd: REGISTRY_DIR_PATH, encoding: "utf8", stdio: "pipe" },
    );

    if (result.trim()) {
      console.error("❌ Registry submodule is not up to date!");
      console.error("There are new commits available on the remote:");
      console.error(result);
      console.error(
        "Please update the registry submodule before tagging a release:",
      );
      console.error("  pnpm run scripts:update-registry");
      throw new Error("Registry submodule is not up to date");
    }

    console.log("✅ Registry submodule is up to date");
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Registry submodule is not up to date"
    ) {
      throw error;
    }
    console.error("Error checking registry submodule:", error);
    throw new Error("Failed to check registry submodule");
  }
}

/**
 * The next prerelease of the version after `baseVersion`: one past the highest
 * tag of that `channel` there, or `.0` for the first.
 */
function getNextPrereleaseVersion(
  baseVersion: string,
  releaseType: "minor" | "patch",
  channel: "alpha" | "beta",
): string {
  const nextVersion = semver.inc(baseVersion, releaseType);
  if (!nextVersion) {
    throw new Error(`Failed to increment version from ${baseVersion}`);
  }

  try {
    const existingTags = execSync("git tag -l", { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter((tag) => tag.startsWith("v"))
      .map((tag) => tag.slice(1));

    const channelTags = existingTags
      .map((tag) => semver.parse(tag))
      .filter((parsed): parsed is semver.SemVer => {
        if (!parsed) {
          return false;
        }
        return (
          parsed.prerelease.length > 0 &&
          parsed.prerelease[0] === channel &&
          parsed.major === semver.major(nextVersion) &&
          parsed.minor === semver.minor(nextVersion) &&
          parsed.patch === semver.patch(nextVersion)
        );
      })
      .sort((a, b) => {
        const aBeta = (a.prerelease[1] as number) || 0;
        const bBeta = (b.prerelease[1] as number) || 0;
        return bBeta - aBeta;
      });

    const latest = channelTags[0];
    if (!latest) {
      return `${nextVersion}-${channel}.0`;
    }

    const latestNumber = (latest.prerelease[1] as number) || 0;
    return `${nextVersion}-${channel}.${latestNumber + 1}`;
  } catch {
    return `${nextVersion}-${channel}.0`;
  }
}

async function main() {
  try {
    refuseUnknownOptions();
    const versionType = process.argv[2] as "minor" | "patch" | undefined;
    const channel = prereleaseChannel(process.argv[3]);
    const releaseType = versionType || "patch";

    if (versionType && !["minor", "patch"].includes(versionType)) {
      throw new Error(
        `Invalid version type: ${versionType}. Must be "patch" or "minor"`,
      );
    }

    const notesPath = releaseNotesPath();

    // The publish job refuses the same thing, after every leg has built.
    requireFeedPublicKeys(UPDATE_FEED_PUBLIC_KEYS);
    checkRegistrySubmodule();
    syncReleaseTags();
    const branch = currentBranch();
    syncBranch(branch);

    const packageJsonPath = path.join(process.cwd(), "package.json");

    const packageJson = await readPackage();

    const currentVersion = packageJson.version;
    const newVersion =
      chosenVersion() ??
      (channel
        ? getNextPrereleaseVersion(currentVersion, releaseType, channel)
        : semver.inc(currentVersion, releaseType));

    if (!newVersion) {
      throw new Error(`Failed to increment version from ${currentVersion}`);
    }

    if (!semver.gt(newVersion, currentVersion)) {
      throw new Error(
        `Next version ${newVersion} is not greater than package.json version ${currentVersion}. ` +
          "If you recently pulled main, run: git fetch origin --tags",
      );
    }

    const versionLabel = channel ? `${releaseType} ${channel}` : releaseType;
    console.log(
      `Updating ${versionLabel} version from ${currentVersion} to ${newVersion}`,
    );

    await updatePackage(packageJsonPath, { version: newVersion });

    const tagName = `v${newVersion}`;
    const commitMessage = `release: ${tagName}`;
    // By path, so whatever another agent has staged stays out of the commit.
    git(["commit", "-m", commitMessage, "--", "package.json"]);
    createTag(tagName, notesPath);

    if (process.argv.includes("--no-push")) {
      console.log(
        `Not pushed. Push both at once: git push --atomic origin HEAD:refs/heads/${branch} refs/tags/${tagName}`,
      );
    } else {
      pushRelease(branch, tagName, notesPath);
    }

    console.log(`Successfully released version ${newVersion}`);
    console.log(`Commit: ${commitMessage}`);
    console.log(`Tag: ${tagName}`);
  } catch (error) {
    console.error("Error during release:", error);
    process.exit(1);
  }
}

/** A release can't be taken back, so an option it doesn't know, `--help` among them, stops it before anything is done. */
function refuseUnknownOptions() {
  parseArgs({
    allowPositionals: true,
    options: {
      notes: { type: "string" },
      onto: { type: "string" },
      version: { type: "string" },
    },
  });
}

/**
 * The prerelease channel named after the version type, if any. An alpha
 * sorts below a beta of the same version and the alpha channel takes betas
 * too, so an alpha is cut as a minor, ahead of every beta of the current line.
 */
function prereleaseChannel(
  arg: string | undefined,
): "alpha" | "beta" | undefined {
  if (arg === undefined || arg.startsWith("--")) {
    return undefined;
  }
  if (arg === "alpha" || arg === "beta") {
    return arg;
  }
  throw new Error(`Invalid channel: ${arg}. Must be "beta" or "alpha"`);
}

/**
 * The exact version named by `--version`, for a release that skips ahead of
 * the next number (a milestone beta). It must still be greater than the
 * package's version, which the caller checks.
 */
function chosenVersion(): string | undefined {
  const index = process.argv.indexOf("--version");
  if (index === -1) {
    return undefined;
  }
  const version = semver.valid(process.argv[index + 1] ?? "");
  if (!version) {
    throw new Error(
      `--version needs a valid version, got ${String(process.argv[index + 1])}`,
    );
  }
  return version;
}

/**
 * The release notes file named by `--notes`. A release cut without one still
 * tags, and says what it gives up.
 */
function releaseNotesPath(): string | undefined {
  const index = process.argv.indexOf("--notes");
  const file = index === -1 ? undefined : process.argv[index + 1];
  if (!file) {
    console.warn(
      "⚠️  No --notes: Slack and the release page will list commits grouped by scope instead of release notes.",
    );
    return undefined;
  }
  // pnpm runs this from apps/studio, so a relative path resolves from there.
  const resolved = path.resolve(file);
  if (!readFileSync(resolved, "utf8").trim()) {
    throw new Error(`Release notes file is empty: ${resolved}`);
  }
  return resolved;
}

function git(args: string[]) {
  execFileSync("git", args, { stdio: "inherit" });
}

function gitOutput(args: string[]) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/**
 * The branch on origin the release goes to: `--onto <branch>` when given, so
 * a detached verify worktree can release exactly what it checked, otherwise
 * the branch checked out here.
 */
function currentBranch() {
  const index = process.argv.indexOf("--onto");
  if (index !== -1) {
    const onto = process.argv[index + 1];
    if (!onto || onto.startsWith("--")) {
      throw new Error("--onto needs the branch on origin to release to.");
    }
    return onto;
  }
  const branch = gitOutput(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === "HEAD") {
    throw new Error(
      "HEAD is detached. Pass --onto <branch> to release it to that branch on origin.",
    );
  }
  return branch;
}

/**
 * Rebases the branch onto origin's before anything is committed, so the
 * release commit sits on top of everything already pushed and the push that
 * follows is a fast-forward rather than a merge.
 */
function syncBranch(branch: string) {
  console.log(`Fetching ${branch} from origin...`);
  git(["fetch", "origin", branch]);
  const behind = gitOutput(["log", "--oneline", `HEAD..origin/${branch}`]);
  if (!behind) {
    console.log(`✅ ${branch} has everything on origin`);
    return;
  }
  console.log(
    `Rebasing onto origin/${branch}, which brings in commits the release will include:`,
  );
  console.log(behind);
  try {
    rebaseOnto(branch);
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} Nothing was committed. Bring ${branch} up to date by hand, then run this again.`,
    );
  }
}

function rebaseOnto(branch: string) {
  try {
    git(["pull", "--rebase", "--autostash", "origin", branch]);
  } catch {
    try {
      execFileSync("git", ["rebase", "--abort"], { stdio: "ignore" });
    } catch {
      // The pull failed before a rebase started.
    }
    throw new Error(`Rebasing onto origin/${branch} failed and was undone.`);
  }
}

/**
 * The tag's message is the release notes: the release workflow posts their
 * summary to Slack and publishes them as the release body. With none, it falls
 * back to the commits grouped by scope.
 */
function createTag(tagName: string, notesPath: string | undefined) {
  git(
    notesPath
      ? ["tag", "--cleanup=verbatim", "-F", notesPath, tagName]
      : ["tag", "-m", "", tagName],
  );
}

const PUSH_ATTEMPTS = 3;

/**
 * Pushes the branch and the tag in one atomic push, so the tag never lands
 * without the branch that contains it. When origin moved since the fetch, the
 * unpushed tag is deleted, the release commit is rebased onto origin, and the
 * tag is made again on the rebased commit. Merging origin in instead would
 * keep the tag but leave a merge commit on the branch.
 */
function pushRelease(
  branch: string,
  tagName: string,
  notesPath: string | undefined,
) {
  for (let attempt = 1; ; attempt++) {
    console.log(`Pushing ${branch} and ${tagName}...`);
    try {
      git([
        "push",
        "--atomic",
        "origin",
        `HEAD:refs/heads/${branch}`,
        `refs/tags/${tagName}`,
      ]);
      console.log(
        `✅ Pushed ${branch} and ${tagName}; the release build starts from the tag`,
      );
      return;
    } catch {
      if (attempt === PUSH_ATTEMPTS) {
        throw new Error(
          `Push was rejected ${PUSH_ATTEMPTS} times. ${tagName} exists locally on HEAD and nothing was pushed.`,
        );
      }
      console.log(
        `Push rejected. Rebasing onto origin/${branch} and tagging again.`,
      );
      git(["tag", "-d", tagName]);
      git(["fetch", "origin", branch]);
      try {
        rebaseOnto(branch);
      } catch (error) {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)} HEAD is the untagged release commit. Rebase it onto origin/${branch} by hand, then tag and push it rather than rerunning this script, which would bump the version again: git tag ${notesPath ? `--cleanup=verbatim -F ${notesPath}` : '-m ""'} ${tagName} && git push --atomic origin HEAD:refs/heads/${branch} refs/tags/${tagName}`,
        );
      }
      createTag(tagName, notesPath);
    }
  }
}

function syncReleaseTags() {
  console.log("Fetching release tags from origin...");
  execSync("git fetch origin --tags", { stdio: "inherit" });
  console.log("✅ Release tags are up to date");
}

await main();
