import { APP_NAME } from "@instrument-org/shared";
import {
  FOLDER_VARIABLES,
  PROJECT_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "../../constants";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { instructionsInContext } from "../../lib/instructions-in-context";
import { neutralizeTags, systemNote } from "./system-note";

/** Where a project's primary folder is, as a part names it. */
type ProjectPlace = {
  folder?: string;
  instructionsFile?: string;
  instructionsNotRead?: true;
  missing?: true;
  name: string;
};

/**
 * Tells the agent which project this chat is filed under: its name, its mark,
 * and the line saying what belongs there, then its instructions and
 * folders. Rendered only when it differs from the last note, so a chat
 * filed once is told once, and told again when the user changes the
 * project's instructions or folders, or its folder leaves this computer. A
 * project renamed, moved or deleted since is told with what it `was`, since
 * the session's earlier replies and commands name the old folder.
 */
export function projectModelNote({
  project,
  was,
}: SessionMessageDataPart.ProjectDataPart) {
  if (project === null) {
    return systemNote`
      ${noProjectText(was)}
    `;
  }
  const mark = project.emoji ? `${project.emoji} ` : "";
  const about = project.about ? ` (${project.about})` : "";
  const file = instructionsFileName(project);
  const instructions = instructionsInContext({
    file: instructionsPath(project),
    instructions: project.instructions,
  });
  const standing = [
    ...(instructions
      ? [
          `What every chat under "${project.name}" is told, from its ${file}:\n<project_instructions>\n${neutralizeTags(instructions, ["project_instructions"])}\n</project_instructions>`,
        ]
      : project.instructionsNotRead
        ? [
            `${notReadText(project)} Keep following the previous instructions for "${project.name}", if any. The user doesn't know they weren't read.`,
          ]
        : []),
    ...(project.folders?.length
      ? [
          `Folders the work under "${project.name}" uses, attached to this chat: ${project.folders.map((folder) => `\`${folder}\``).join(", ")}.`,
        ]
      : []),
  ];
  const filed = `This chat is filed under the project ${mark}"${project.name}"${about}; read the chat through it. ${[filedFolderText(project), ...(was ? [wasText(was, project)] : [])].join(" ")}`;
  return systemNote`
    ${[filed, ...standing].join("\n\n")}
  `;
}

/** That a chat has no project, and which one it had where that was deleted. */
function noProjectText(
  was: SessionMessageDataPart.ProjectDataPart["was"],
): string {
  const none = "This chat has no project now";
  if (was === undefined) {
    return `${none}.`;
  }
  const deleted = `${none}: "${was.name}" was deleted.`;
  return was.folder !== undefined && was.folderGone
    ? `${deleted} Its folder, \`${was.folder}/\`, is gone; save nothing there.`
    : deleted;
}

/** What a project renamed or moved since the last note was called, and where its folder was. */
function wasText(
  was: NonNullable<SessionMessageDataPart.ProjectDataPart["was"]>,
  { name }: ProjectPlace,
): string {
  const said = [
    ...(was.name === name ? [] : [`it was called "${was.name}"`]),
    ...(was.folder === undefined
      ? []
      : [
          `its folder was \`${was.folder}/\`${was.folderGone ? ", which is gone; save nothing there" : ""}`,
        ]),
  ].join(", and ");
  return `Before, ${said}.`;
}

/** What the filed note says of the project's folder. */
function filedFolderText(project: ProjectPlace): string {
  if (project.missing) {
    return project.folder === undefined
      ? "Its folder is not on this computer."
      : `Its folder, \`${project.folder}/\`, is not on this computer.`;
  }
  if (project.folder === undefined) {
    // A part from before builds named the folder: it was in `Projects/`.
    return `Its folder, \`${PROJECTS_FOLDER_NAME}/${project.name}/\` in the user's ${APP_NAME} folder (\`$${FOLDER_VARIABLES.project}\`), has the project's finished work, and its ${PROJECT_FILE_NAME} is what every chat under it should know.`;
  }
  return `Its folder is \`${project.folder}/\` (\`$${FOLDER_VARIABLES.project}\`), and its ${instructionsFileName(project)} there is what every chat under it should know.`;
}

/** Says a project's instructions are there and were not read, never that it has none. */
function notReadText(project: ProjectPlace): string {
  return `Its instructions in \`${instructionsPath(project)}\` could not be read for this message; the file may still be downloading from the cloud.`;
}

/** The name of the file a project's instructions are in. */
function instructionsFileName(project: ProjectPlace): string {
  return project.instructionsFile ?? PROJECT_FILE_NAME;
}

/** Where the whole of a project's instructions is, for a note that cuts them. */
function instructionsPath(project: ProjectPlace): string {
  return project.folder === undefined
    ? `${PROJECTS_FOLDER_NAME}/${project.name}/${PROJECT_FILE_NAME}`
    : `${project.folder}/${instructionsFileName(project)}`;
}

/** How a mention names a project's folder, in its parentheses. */
function mentionedFolder(project: ProjectPlace): string {
  if (project.missing) {
    return project.folder === undefined
      ? "its folder is not on this computer"
      : `\`${project.folder}/\`, not on this computer`;
  }
  return project.folder === undefined
    ? `\`${PROJECTS_FOLDER_NAME}/${project.name}/\``
    : `\`${project.folder}/\``;
}

/**
 * Tells the agent which other projects the user named in their message, with
 * each one's instructions, to work this message by: the chat stays under its
 * own project, or none.
 */
export function projectMentionsModelNote({
  projects,
}: SessionMessageDataPart.ProjectMentionsDataPart) {
  const named = projects.map((project) => {
    const mark = project.emoji ? `${project.emoji} ` : "";
    const instructions = instructionsInContext({
      file: instructionsPath(project),
      instructions: project.instructions,
    });
    const said = `The user named the project ${mark}"${project.name}" (${mentionedFolder(project)}) in the message above.`;
    if (instructions) {
      return `${said} Follow its instructions for this message, from its ${instructionsFileName(project)}:\n<project_instructions>\n${neutralizeTags(instructions, ["project_instructions"])}\n</project_instructions>`;
    }
    if (project.instructionsNotRead) {
      return `${said} ${notReadText(project)} The user doesn't know they weren't read.`;
    }
    return project.missing
      ? said
      : `${said} It has no instructions; its folder has its finished work.`;
  });
  return systemNote`
    ${[...named, "Naming a project does not move this chat into it."].join("\n\n")}
  `;
}
