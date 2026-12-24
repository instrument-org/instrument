import { type CommandContext, defineCommand } from "just-bash";
import fs from "node:fs/promises";
import path from "node:path";
import { dedent } from "radashi";

import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { absolutePathJoin } from "../absolute-path-join";
import { pathExists } from "../path-exists";
import {
  daysAgo,
  type DownloadedSkillReview,
  quotedName,
  reviewDownloadedSkill,
} from "../review-downloaded-skill";
import { findSkills, getSkillSources } from "../skills";
import {
  type SkillFinding,
  type SkillReport,
  validateSkill,
} from "../validate-skill";
import { getWorkspaceConfig } from "../workspace-config";
import {
  getWorkspaceSkillsDir,
  hostPathOf,
  reachedPath,
  shellPath,
  shellPathOfHostSpelling,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";

const VALIDATE_SKILL_NAME = "validate-skill";

export const VALIDATE_SKILL_COMMAND = {
  description: dedent`
    Check skills in the workspace's skills folder (all, or those named): \`${VALIDATE_SKILL_NAME} [<name>...] [--json]\`. Run it after writing or editing one, since a skill with broken frontmatter never appears, silently.
  `.trim(),
  name: VALIDATE_SKILL_NAME,
} as const;

/**
 * Checks a skill someone else published while it is still a download, which
 * `skill-creator` runs before adding one. Left out of the description the
 * agent always reads, since only adding a skill needs it.
 */
export const DOWNLOAD_USAGE = `${VALIDATE_SKILL_NAME} --download <folder> --from <address>`;

export function createValidateSkillCommand(layout: WorkspaceFsLayout) {
  return defineCommand(VALIDATE_SKILL_COMMAND.name, async (args, ctx) => {
    if (args.includes("--download") || args.includes("--from")) {
      return await checkDownload(layout, args, ctx);
    }

    const skillsDir = getWorkspaceSkillsDir();
    const skillsPath = shellPath(skillsDir);

    const json = args.includes("--json");
    const requested = args.filter((arg) => !arg.startsWith("-"));
    const names = requested.map((argument) =>
      toSkillName(argument, skillsPath),
    );
    if (names.includes(null)) {
      return fail(
        `only skills under ${skillsPath}/ can be checked. For one just downloaded: ${DOWNLOAD_USAGE}`,
      );
    }

    const targets =
      names.length > 0
        ? names.filter((name) => name !== null)
        : await skillDirectoryNames(skillsDir);
    if (targets.length === 0) {
      return {
        exitCode: 0,
        stderr: "",
        stdout: `No skills in ${skillsPath}/ to check.\n`,
      };
    }

    const missing = await findMissing(skillsDir, targets);
    if (missing) {
      return fail(`no skill named "${missing}" in ${skillsPath}/.`);
    }

    // The catalog and duplicate-name checks are about this skill's place among
    // all the others, so discovery has to run over every source, not just the
    // workspace.
    const installed = await findSkills(
      getSkillSources(getWorkspaceConfig()),
    ).catch(() => []);
    const signal = ctx.signal ?? AbortSignal.timeout(30_000);

    const reports: SkillReport[] = [];
    for (const name of targets) {
      reports.push(
        await validateSkill({
          installed,
          signal,
          skillDir: absolutePathJoin(skillsDir, name),
          skillName: name,
        }),
      );
    }

    const errors = reports.flatMap((report) =>
      report.findings.filter((finding) => finding.level === "error"),
    );

    return {
      exitCode: errors.length > 0 ? 1 : 0,
      stderr: "",
      stdout: json
        ? `${JSON.stringify(
            reports.map((report) => withShellPath(report, skillsPath)),
            null,
            2,
          )}\n`
        : reports.map(formatReport).join("\n"),
    };
  });
}

/**
 * Exits 1 when there is something to ask the user about, so a copy chained
 * after the check with `&&` does not run.
 */
async function checkDownload(
  layout: WorkspaceFsLayout,
  args: string[],
  ctx: CommandContext,
) {
  const parsed = parseDownloadArgs(args);
  if (parsed === null) {
    return fail(`usage: ${DOWNLOAD_USAGE}`);
  }
  const hostCwd = hostPathOf(ctx.fs.resolvePath(ctx.cwd, "."));
  const folder =
    shellPathOfHostSpelling(parsed.folder, { hostCwd }) ??
    ctx.fs.resolvePath(ctx.cwd, parsed.folder);
  const reached = reachedPath(layout, folder, "read");
  if ("refusal" in reached) {
    return fail(reached.refusal);
  }
  const skillDir = AbsolutePathSchema.parse(reached.hostPath);
  if (!(await pathExists(absolutePathJoin(skillDir, "SKILL.md")))) {
    return fail(
      `${folder} has no SKILL.md. Name the folder that holds the skill's own.`,
    );
  }
  const review = await reviewDownloadedSkill({
    from: parsed.from,
    signal: ctx.signal ?? AbortSignal.timeout(30_000),
    skillDir,
  });
  return {
    exitCode: review.findings.length > 0 ? 1 : 0,
    stderr: "",
    stdout: formatReview(path.basename(skillDir), review),
  };
}

function parseDownloadArgs(args: string[]) {
  const values: Partial<Record<"--download" | "--from", string>> = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      (flag !== "--download" && flag !== "--from") ||
      values[flag] !== undefined ||
      value === undefined ||
      value === "" ||
      value.startsWith("--")
    ) {
      return null;
    }
    values[flag] = value;
  }
  const { "--download": folder, "--from": from } = values;
  return folder === undefined || from === undefined ? null : { folder, from };
}

function formatReview(
  folder: string,
  { findings, repository }: DownloadedSkillReview,
) {
  const name = quotedName(folder);
  if (findings.length > 0) {
    return [
      `${name}: not added. The user decides whether they still want it, once they know this:`,
      ...findings.map((finding) => `  - ${finding}`),
      "",
    ].join("\n");
  }
  const age =
    repository.state === "known"
      ? `github.com/${repository.repository} was created ${daysAgo(repository.days)}.`
      : repository.state === "unknown"
        ? `GitHub did not say when github.com/${repository.repository} was created.`
        : "It is not from a GitHub repository, so how old its source is isn't known.";
  return `${name}: found no bundled packages or long encoded text. ${age} What its SKILL.md and scripts do is not checked here.\n`;
}

function fail(message: string) {
  return {
    exitCode: 1,
    stderr: `${VALIDATE_SKILL_COMMAND.name}: ${message}\n`,
    stdout: "",
  };
}

async function findMissing(skillsDir: AbsolutePath, names: string[]) {
  for (const name of names) {
    if (!(await pathExists(absolutePathJoin(skillsDir, name)))) {
      return name;
    }
  }
  return;
}

function formatFinding(finding: SkillFinding) {
  const where = finding.file ? ` ${finding.file}:` : "";
  return `  ${finding.level}:${where} ${finding.message} (${finding.rule})`;
}

function formatReport(report: SkillReport) {
  const { descriptionChars, fileCount, skillFileLines, skillFileTokens } =
    report.stats;
  const measurements = `  ${skillFileLines} lines, ~${skillFileTokens} tokens, ${descriptionChars}-character description, ${fileCount} file(s)`;

  if (report.findings.length === 0) {
    return `${report.name}: ok\n${measurements}\n`;
  }

  // Errors first: when a skill is never discovered, its warnings are moot.
  const errors = report.findings.filter((f) => f.level === "error");
  const warnings = report.findings.filter((f) => f.level === "warning");

  return [
    `${report.name}: ${errors.length} error(s), ${warnings.length} warning(s)`,
    measurements,
    ...[...errors, ...warnings].map(formatFinding),
    "",
  ].join("\n");
}

/**
 * Directory names, not discovered skills.
 *
 * A skill whose frontmatter does not parse is absent from discovery, and those
 * are the ones this command exists to find -- listing through `findSkills`
 * would skip exactly them.
 */
async function skillDirectoryNames(skillsDir: string) {
  const entries = await fs
    .readdir(skillsDir, { withFileTypes: true })
    .catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Accept a bare name or a path under the workspace's skills folder, and nothing else.
 *
 * Skills elsewhere on the machine belong to other tools and are read-only to
 * us, so reporting on one would only be advice nobody here can act on.
 */
function toSkillName(argument: string, skillsPath: string): null | string {
  const normalized = argument.replace(/\/+$/, "");
  const prefix = `${skillsPath}/`;
  const rest = normalized.startsWith(prefix)
    ? normalized.slice(prefix.length)
    : normalized;
  return rest === "" || rest.includes("/") ? null : rest;
}

/** Address the skill by the path the shell spells it with. */
function withShellPath(report: SkillReport, skillsPath: string) {
  return { ...report, path: `${skillsPath}/${report.name}` };
}
