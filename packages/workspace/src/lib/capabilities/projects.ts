import {
  isProjectIconName,
  PROJECT_COLOR_HEXES,
  PROJECT_COLOR_NAMES,
  PROJECT_ICON_GROUPS,
  PROJECT_ICONS,
  projectColorName,
  suggestProjectIcons,
} from "@instrument-org/shared/project-marks";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { CLAUDE_FILE_NAME, PROJECT_FILE_NAME } from "../../constants";
import {
  PROJECTS_ARE_THE_CHATS,
  PROJECTS_COMMAND,
} from "../../model-text/commands/projects-command";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { recordAsk } from "../chat/asks";
import {
  createProject,
  type ListedProject,
  listProjects,
  newProjectFolder,
  type ProjectChange,
  projectName,
  updateProject,
} from "../chat/projects";
import { keepOriginal } from "../chat/turn-originals";
import { canonicalizeThroughMissing, withoutDataVolume } from "../host-path";
import { chatReach } from "../permissions/chat-rules";
import { folderAsk } from "../permissions/rules-fs";
import { ABOVE_REPLY_BOX } from "../screen-words";
import {
  recordProjectChange,
  recordProjectFolder,
  recordSetupTouch,
} from "../setup-changes";
import { hostPathOf, shellPath } from "../workspace-fs-layout";
import { type CapabilityContext, defineCapability, type Gate } from "./define";

const NAME = PROJECTS_COMMAND.name;

/** Changing the person's projects is the chat's, from what a task reports. */
const PROJECTS = {
  roleRefusal: PROJECTS_ARE_THE_CHATS,
  roles: ["chat"],
} as const;

const ListedProjectOutput = z.object({
  about: z.string().optional(),
  /** By its palette name, or as written where it is not one of the palette. */
  color: z.string().optional(),
  emoji: z.string().optional(),
  /** Its own folder on this computer, as the shell spells it. */
  folder: z.string().optional(),
  /** Its other folders on this computer, as the shell spells them. */
  folders: z.array(z.string()).optional(),
  icon: z.string().optional(),
  id: z.string(),
  /** Its folder is not on this computer: none here, or none on disk where it was. */
  missing: z.boolean().optional(),
  name: z.string(),
  retired: z.boolean().optional(),
});

/** The projects in use, which a chat can be filed under. */
export async function projectsInUse(): Promise<ListedProject[]> {
  return (await listProjects()).filter((project) => project.retired !== true);
}

/** A project's color as the person picks it: its palette name, or the value its file has. */
function colorWord(color: string | undefined): string | undefined {
  return color === undefined ? undefined : (projectColorName(color) ?? color);
}

export const projectsList = defineCapability({
  input: z.object({
    retired: z
      .boolean()
      .default(false)
      .describe("the retired projects too, marked (retired)"),
  }),
  name: "projects.list",
  output: z.array(ListedProjectOutput),
  async run({ retired }) {
    const listed = (await listProjects()).filter(
      (project) => retired || project.retired !== true,
    );
    return Promise.all(
      listed.map(async (project) => {
        const color = colorWord(project.color);
        const others = (project.folders ?? []).map((each) =>
          shellPath(each.path),
        );
        return {
          ...(project.about ? { about: project.about } : {}),
          ...(color ? { color } : {}),
          ...(project.emoji ? { emoji: project.emoji } : {}),
          ...(project.folder === undefined
            ? {}
            : { folder: shellPath(project.folder) }),
          ...(others.length > 0 ? { folders: others } : {}),
          ...(project.icon ? { icon: project.icon } : {}),
          id: project.id,
          ...((await folderHere(project)) ? {} : { missing: true }),
          name: project.name,
          ...(project.retired ? { retired: true } : {}),
        };
      }),
    );
  },
  summary:
    "The projects in use, each by its name and id, with its folder, its icon or emoji and its color.",
  surfaces: {
    cli: { help: "", words: ["projects", "list"] },
    script: {},
  },
  text: (projects) =>
    projects.length === 0
      ? "There are no projects yet."
      : projects
          .map((project) =>
            [
              `  ${project.name}  ${project.id}`,
              project.icon && `icon ${project.icon}`,
              project.emoji && `emoji ${project.emoji}`,
              project.color && `color ${project.color}`,
              project.missing
                ? project.folder === undefined
                  ? "folder not on this computer"
                  : `folder ${project.folder}/ (not on this computer)`
                : project.folder && `folder ${project.folder}/`,
              project.folders?.length && `also ${project.folders.join(", ")}`,
              project.retired && "(retired)",
            ]
              .filter(Boolean)
              .join("  "),
          )
          .join("\n"),
});

/** Whether a project's own folder is on this computer, there on disk. */
async function folderHere(project: ListedProject): Promise<boolean> {
  return (
    project.folder !== undefined &&
    (await fs.promises.stat(project.folder).then(
      (stats) => stats.isDirectory(),
      () => false,
    ))
  );
}

/** The word that puts a chat or a tab group under no project. */
export const NO_PROJECT = "none";

/** The project a word names, by its name whatever its case, or by its id. */
export function projectNamed<T extends { id: string; name: string }>(
  projects: readonly T[],
  word: string,
): T | undefined {
  const lowered = word.toLowerCase();
  return projects.find(
    (project) => project.id === word || project.name.toLowerCase() === lowered,
  );
}

const projectArg = z.string({
  error: `which project? ${NAME} list names them.`,
});

/** The project named, or an error that names the ones there are. */
async function findProject(word: string): Promise<ListedProject> {
  const projects = await listProjects();
  const found = projectNamed(projects, word);
  if (!found) {
    throw new Error(
      `no project named "${word}". ${NAME} list names them, and ${NAME} list --retired the retired ones too.`,
    );
  }
  return found;
}

type ProjectFieldChange = SessionMessageDataPart.ProjectFieldChange;

/**
 * Writes the change, records it for the note under the reply, and says what
 * was done, field by field. A field set to what it already was is said and
 * left alone.
 */
async function changeProject(
  project: ListedProject,
  change: ProjectChange,
): Promise<string> {
  await updateProject(project.id, change);
  const after = (await listProjects()).find((each) => each.id === project.id);
  if (!after) {
    throw new Error(`${project.name} could not be changed.`);
  }
  return recordedChange(project, after);
}

/** Records what changed between a project before and after, field by field, and says it. */
function recordedChange(project: ListedProject, after: ListedProject): string {
  const fields: ProjectFieldChange[] = [];
  if (after.name !== project.name) {
    fields.push({ after: after.name, before: project.name, field: "name" });
  }
  for (const field of ["about", "color", "emoji", "icon"] as const) {
    const before = project[field] ?? null;
    const now = after[field] ?? null;
    if (before !== now) {
      fields.push({ after: now, before, field });
    }
  }
  if (Boolean(after.retired) !== Boolean(project.retired)) {
    fields.push({
      after: Boolean(after.retired),
      before: Boolean(project.retired),
      field: "retired",
    });
  }
  if (fields.length === 0) {
    return `${after.name} already was that; nothing changed.`;
  }
  recordProjectChange(
    { after: lookOf(after), before: lookOf(project), id: after.id },
    fields,
  );
  const said = `Changed ${after.name}: ${fields.map(saidChange).join(", ")}.`;
  return after.folder !== undefined &&
    project.folder !== undefined &&
    after.folder !== project.folder
    ? `${said} Its folder moved to ${shellPath(after.folder)}/ with it.`
    : said;
}

/** What a project's mark is drawn from, as the changes card draws it. */
function lookOf(project: {
  color?: string;
  emoji?: string;
  icon?: string;
  name: string;
}): SessionMessageDataPart.ProjectLook {
  return {
    ...(project.color ? { color: project.color } : {}),
    ...(project.emoji ? { emoji: project.emoji } : {}),
    ...(project.icon ? { icon: project.icon } : {}),
    name: project.name,
  };
}

function saidChange(change: ProjectFieldChange): string {
  switch (change.field) {
    case "name": {
      return `renamed from ${change.before}`;
    }
    case "retired": {
      return change.after ? "retired" : "back in use";
    }
    case "color": {
      return `color ${colorWord(change.before ?? undefined) ?? "none"} → ${colorWord(change.after ?? undefined) ?? "none"}`;
    }
    case "about":
    case "emoji":
    case "icon": {
      return `${change.field} ${change.before ?? "none"} → ${change.after ?? "none"}`;
    }
  }
}

const colorInput = z
  .enum(PROJECT_COLOR_NAMES)
  .optional()
  .describe("its color, from the app's palette");

const emojiInput = z.string().trim().min(1).max(8).optional();

const iconInput = z
  .string()
  .refine(isProjectIconName, {
    error: (issue) =>
      `"${String(issue.input)}" is not one of the app's icons. ${NAME} icons <words> finds ones that fit.`,
  })
  .optional();

/** A project shows an icon or an emoji, so a command takes one. */
const oneMark = {
  check: (input: { emoji?: string; icon?: string }) =>
    !(input.icon && input.emoji),
  error: "an icon or an emoji, not both: a project shows one.",
};

/**
 * A folder a command names, as its absolute path on this computer: from
 * the shell's folder on the command line, by its full path in a script.
 */
async function namedFolderPath(
  named: string,
  ctx: CapabilityContext,
): Promise<string> {
  if (ctx.resolveShellPath) {
    // Resolved without a look through the shell, which on Windows refuses
    // a folder outside the chat's reach and would tell the agent to ask for
    // it over the card the gate puts up.
    return withoutDataVolume(
      path.resolve(hostPathOf(ctx.resolveShellPath(named))),
    );
  }
  if (!path.isAbsolute(named)) {
    throw new Error(`${named}: a script names a folder by its full path.`);
  }
  return withoutDataVolume(path.resolve(named));
}

/**
 * Whether a folder is there to be a project's: nothing where it is, and
 * otherwise what to say. One the system will not let the app look at yet
 * (a folder macOS asks about) counts as there, so its card can go up.
 */
async function folderMissing(hostPath: string): Promise<string | undefined> {
  try {
    const stats = await fs.promises.stat(hostPath);
    return stats.isDirectory()
      ? undefined
      : `${shellPath(hostPath)} is a file, not a folder.`;
  } catch (error) {
    return error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
      ? `there is no folder at ${shellPath(hostPath)}. Make it first with mkdir -p, or name one that is there.`
      : undefined;
  }
}

/**
 * The gate on giving a project a folder: allowed where the chat already
 * reaches it to change (a folder granted in it or allowed in Settings, or
 * the Instrument folder), and otherwise the card `ask_permission` raises,
 * asking for that folder itself, so a project never opens a folder the person has not said yes
 * to. The command runs again once they allow it.
 */
async function folderGate(
  hostPath: string,
  ctx: CapabilityContext,
  reason: string,
): Promise<Gate> {
  const missing = await folderMissing(hostPath);
  if (missing !== undefined) {
    return { kind: "refused", message: missing };
  }
  const { rules } = await chatReach(ctx.chatId);
  const shown = (each: string) => JSON.stringify(shellPath(each));
  // A link is asked of where it leads too, since the sandbox opens the
  // project's folder there: a link to a closed folder, made in one the chat
  // reaches, would otherwise open it with no card.
  const real = canonicalizeThroughMissing(hostPath);
  const asked =
    real === null || withoutDataVolume(real) === hostPath
      ? [hostPath]
      : [hostPath, withoutDataVolume(real)];
  for (const each of asked) {
    const decided = folderAsk({ hostPath: each, rules, shown });
    if ("refusal" in decided) {
      return { kind: "refused", message: decided.refusal };
    }
    if (decided.allowed) {
      continue;
    }
    // The card asks for the folder the project takes, which the person
    // named, never a broader one above it as a card for a path in it would.
    const askId = await recordAsk({ ...ctx.asker, reason }, "folder", each);
    return {
      askId,
      kind: "card",
      message: `${shown(each)} is not a folder this chat reaches, so nothing was changed. The user now sees a card ${ABOVE_REPLY_BOX} asking for ${shown(each)}; your turn ends here, and once they allow it, run this command again.`,
    };
  }
  return { kind: "allowed" };
}

/** A project as listed now, after a change to it. */
async function listedNow(projectId: string): Promise<ListedProject> {
  const found = (await listProjects()).find((each) => each.id === projectId);
  if (!found) {
    throw new Error(`${projectId} is not a project.`);
  }
  return found;
}

/**
 * The gate on the folder a new project gets with none named: one already in
 * `Projects/` by its name is asked about like any other, since it can be a
 * link to a folder the chat does not reach. A name a project has, in use or
 * retired, makes no use of it.
 */
async function newFolderGate(
  name: string,
  ctx: CapabilityContext,
  reason: string,
): Promise<Gate> {
  if (projectNamed(await listProjects(), projectName(name))) {
    return { kind: "allowed" };
  }
  const folder = newProjectFolder(name);
  // Of the entry itself, so a link the system won't let the app follow counts.
  const isThere = await fs.promises.lstat(folder).then(
    () => true,
    () => false,
  );
  return isThere ? folderGate(folder, ctx, reason) : { kind: "allowed" };
}

export const projectsCreate = defineCapability({
  input: z
    .object({
      about: z.string().optional().describe("a line on what goes in it"),
      color: colorInput,
      emoji: emojiInput.describe("one emoji to mark it with"),
      folder: z
        .string()
        .optional()
        .describe(
          "a folder already on this computer to be its own, in place of a new one in Projects/",
        ),
      icon: iconInput.describe(
        `an icon from the app's set: ${NAME} icons finds one`,
      ),
      instructions: z
        .string()
        .optional()
        .describe(
          `what every chat under it is told, written to its ${PROJECT_FILE_NAME}, on stdin through a quoted heredoc`,
        ),
      name: z.string({ error: "what is the project called?" }),
    })
    .refine(oneMark.check, { error: oneMark.error }),
  async gate({ folder, name }, ctx) {
    const reason = `To make this folder the project “${projectName(name)}”.`;
    return folder === undefined
      ? newFolderGate(name, ctx, reason)
      : folderGate(await namedFolderPath(folder, ctx), ctx, reason);
  },
  name: "projects.create",
  output: z.string(),
  async run({ about, color, emoji, folder, icon, instructions, name }, ctx) {
    const existing = projectNamed(await listProjects(), projectName(name));
    if (existing && !existing.retired) {
      throw new Error(
        `there already is a project called ${existing.name}. ${NAME} set changes it.`,
      );
    }
    const made = await createProject({
      ...(about?.trim() ? { about: about.trim() } : {}),
      ...(color ? { color: PROJECT_COLOR_HEXES[color] } : {}),
      ...(emoji ? { emoji } : {}),
      ...(folder === undefined
        ? {}
        : { folder: await namedFolderPath(folder, ctx) }),
      ...(icon ? { icon } : {}),
      ...(instructions?.trim() ? { instructions } : {}),
      name,
    });
    const listed = await listedNow(made.id);
    const said = existing
      ? recordedChange(existing, listed)
      : (recordProjectChange({ after: lookOf(listed), id: listed.id }, []),
        `Created ${listed.name}, id ${listed.id}.`);
    return listed.folder === undefined
      ? said
      : `${said} Its folder is ${shellPath(listed.folder)}/${instructions?.trim() ? `, with the instructions in its ${PROJECT_FILE_NAME}` : ""}.`;
  },
  summary:
    "Make a project, on a folder already there or a new one in Projects/, with its icon or emoji, its color, its line on what goes in it and its instructions. A retired one by that name comes back.",
  surfaces: {
    cli: {
      help: `Only when the user asked for a project. A folder or drive they want work
kept in needs none: use the folder and save where work goes as a memory.
A folder outside the ones this chat reaches puts up a card for the user
first; run the command again once they allow it.`,
      positional: ["name"],
      stdin: "instructions",
      words: ["projects", "create"],
    },
  },
  text: (said) => said,
  where: PROJECTS,
});

export const projectsSet = defineCapability({
  input: z
    .object({
      about: z
        .string()
        .optional()
        .describe("a line on what goes in it; empty takes it away"),
      color: colorInput,
      emoji: emojiInput.describe(
        "one emoji to mark it with, which replaces its icon",
      ),
      icon: iconInput.describe(
        `an icon from the app's set, which replaces its emoji: ${NAME} icons finds one`,
      ),
      name: z
        .string()
        .optional()
        .describe(
          "a new name; its folder is renamed too only where the app made it in Projects/",
        ),
      project: projectArg,
    })
    .refine(oneMark.check, { error: oneMark.error }),
  name: "projects.set",
  output: z.string(),
  async run({ about, color, emoji, icon, name, project }) {
    const found = await findProject(project);
    return changeProject(found, {
      ...(about === undefined ? {} : { about: about.trim() }),
      ...(color ? { color: PROJECT_COLOR_HEXES[color] } : {}),
      ...(emoji ? { emoji } : {}),
      ...(icon ? { icon } : {}),
      ...(name === undefined ? {} : { name }),
    });
  },
  summary:
    "Change a project's name, its icon or emoji, its color, or its line on what goes in it.",
  surfaces: {
    cli: { help: "", positional: ["project"], words: ["projects", "set"] },
  },
  text: (said) => said,
  where: PROJECTS,
});

export const projectsAddFolder = defineCapability({
  input: z.object({
    folder: z.string({ error: "which folder?" }),
    project: projectArg,
  }),
  async gate({ folder, project }, ctx) {
    const found = await findProject(project);
    return folderGate(
      await namedFolderPath(folder, ctx),
      ctx,
      `To add this folder to the project “${found.name}”.`,
    );
  },
  name: "projects.add_folder",
  output: z.string(),
  async run({ folder, project }, ctx) {
    const found = await findProject(project);
    const added = await namedFolderPath(folder, ctx);
    const others = (found.folders ?? []).map((each) => each.path);
    if (added === found.folder || others.includes(added)) {
      return `${shellPath(added)} already is one of ${found.name}'s folders; nothing changed.`;
    }
    await updateProject(found.id, {
      folders: [...others, added].map((each) => ({ path: each })),
    });
    recordProjectFolder(found.id, "added", shellPath(added));
    return `Added ${shellPath(added)}/ to ${found.name}'s folders. Every chat under it reaches it from its next command.`;
  },
  summary:
    "Give a project another folder its chats reach, besides its own. One outside the folders this chat reaches puts up a card for the user first.",
  surfaces: {
    cli: {
      help: "",
      positional: ["project", "folder"],
      words: ["projects", "add-folder"],
    },
  },
  text: (said) => said,
  where: PROJECTS,
});

export const projectsRemoveFolder = defineCapability({
  input: z.object({
    folder: z.string({ error: "which folder?" }),
    project: projectArg,
  }),
  name: "projects.remove_folder",
  output: z.string(),
  async run({ folder, project }, ctx) {
    const found = await findProject(project);
    const removed = await namedFolderPath(folder, ctx);
    if (removed === found.folder) {
      throw new Error(
        `${shellPath(removed)} is ${found.name}'s own folder, which only the user changes, in the app.`,
      );
    }
    const others = (found.folders ?? []).map((each) => each.path);
    if (!others.includes(removed)) {
      throw new Error(
        `${shellPath(removed)} is not one of ${found.name}'s folders. ${NAME} list names them.`,
      );
    }
    await updateProject(found.id, {
      folders: others
        .filter((each) => each !== removed)
        .map((each) => ({ path: each })),
    });
    recordProjectFolder(found.id, "removed", shellPath(removed));
    return `Took ${shellPath(removed)}/ out of ${found.name}'s folders; the folder itself is left as it is.`;
  },
  summary:
    "Take one of a project's other folders out of it, leaving the folder itself alone.",
  surfaces: {
    cli: {
      help: "",
      positional: ["project", "folder"],
      words: ["projects", "remove-folder"],
    },
  },
  text: (said) => said,
  where: PROJECTS,
});

export const projectsInstructions = defineCapability({
  input: z.object({
    project: projectArg,
    text: z.string().default(""),
  }),
  name: "projects.instructions",
  output: z.string(),
  async run({ project, text }, ctx) {
    const found = await findProject(project);
    if (!(await folderHere(found))) {
      throw new Error(
        found.folder === undefined
          ? `${found.name}'s folder is not on this computer, so it has no ${PROJECT_FILE_NAME} to write here.`
          : `${found.name}'s folder, ${shellPath(found.folder)}/, is not on this computer, so nothing was written.`,
      );
    }
    const folder = found.folder ?? "";
    const had = [PROJECT_FILE_NAME, CLAUDE_FILE_NAME]
      .map((name) => path.join(folder, name))
      .find((each) => fs.existsSync(each));
    const target = had ?? path.join(folder, PROJECT_FILE_NAME);
    // Written as the app, outside every sandbox: a link the agent put at
    // the file, or at a folder on the way, leads the write nowhere outside
    // the project's folder.
    if (!leadsInside(folder, target)) {
      throw new Error(
        `${shellPath(target)} leads outside ${found.name}'s folder, so nothing was written.`,
      );
    }
    if (!text.trim()) {
      throw new Error(
        had === undefined
          ? `No instructions given, and ${found.name} has none yet. Nothing changed.`
          : `No instructions given, so ${shellPath(had)} is as it was. Read that file to see them.`,
      );
    }
    const kept =
      had === undefined
        ? undefined
        : await keepOriginal({
            bytes: await fs.promises.readFile(had),
            chatId: ctx.chatId,
            hostPath: had,
            isNew: false,
            sessionId: ctx.sessionId,
          });
    await updateProject(found.id, { instructions: text });
    recordSetupTouch({ existedBefore: true, kind: "project", name: found.id });
    const wrote = `Wrote ${found.name}'s instructions to ${shellPath(target)}.`;
    return kept?.note === undefined ? wrote : `${wrote}\n${kept.note}`;
  },
  summary: `Write a project's instructions, what every chat under it is told, to the ${PROJECT_FILE_NAME} in its folder (its ${CLAUDE_FILE_NAME} where it has only that), replacing what is there.`,
  surfaces: {
    cli: {
      help: `The instructions go on stdin through a quoted heredoc so the shell leaves
them alone, or as one quoted argument.`,
      positional: ["project", "text"],
      rest: true,
      stdin: "text",
      words: ["projects", "instructions"],
    },
  },
  text: (said) => said,
  where: PROJECTS,
});

/** A command that takes projects out of the menus or puts them back. */
function retiredCapability({
  aliases,
  summary,
  to,
  word,
}: {
  aliases?: readonly string[];
  summary: string;
  to: boolean;
  word: string;
}) {
  return defineCapability({
    input: z.object({ project: projectArg }),
    name: `projects.${word}`,
    output: z.string(),
    async run({ project }) {
      return changeProject(await findProject(project), { retired: to });
    },
    summary,
    surfaces: {
      cli: {
        ...(aliases ? { aliases } : {}),
        help: "",
        positional: ["project"],
        words: ["projects", word],
      },
    },
    text: (said) => said,
    where: PROJECTS,
  });
}

export const projectsRetire = retiredCapability({
  aliases: ["delete"],
  summary:
    "Delete a project as the app does, which the user can undo: out of the menus, its folder and the chats filed under it left as they are.",
  to: true,
  word: "retire",
});

export const projectsUnretire = retiredCapability({
  summary: "Bring a deleted project back into the menus.",
  to: false,
  word: "unretire",
});

const ListedIcon = z.object({ group: z.string(), name: z.string() });

export const projectsIcons = defineCapability({
  input: z.object({
    words: z
      .array(z.string())
      .default([])
      .describe("what the project is about; none lists every icon"),
  }),
  name: "projects.icons",
  output: z.array(ListedIcon),
  run({ words }) {
    const groupOf = new Map<string, string>(
      PROJECT_ICON_GROUPS.flatMap(
        ({ icons, label }): (readonly [string, string])[] =>
          icons.map((icon: { name: string }) => [icon.name, label] as const),
      ),
    );
    const icons =
      words.length === 0
        ? PROJECT_ICONS
        : suggestProjectIcons(words.join(" "), 12);
    return Promise.resolve(
      icons.map((icon) => ({
        group: groupOf.get(icon.name) ?? "",
        name: icon.name,
      })),
    );
  },
  summary:
    "The icons a project can be marked with, best fit first for the words given.",
  surfaces: {
    cli: {
      help: "",
      positional: ["words"],
      words: ["projects", "icons"],
    },
    script: {},
  },
  text: (icons) =>
    icons.length === 0
      ? `No icon fits those words. ${NAME} icons with other words, or with none for every icon.`
      : icons.map((icon) => `  ${icon.name}  (${icon.group})`).join("\n"),
});

/** Whether `file` is in `folder` where both really are, links followed. */
function leadsInside(folder: string, file: string): boolean {
  const real = canonicalizeThroughMissing(file);
  const realFolder = canonicalizeThroughMissing(folder);
  if (real === null || realFolder === null) {
    return false;
  }
  const relative = path.relative(realFolder, real);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}
