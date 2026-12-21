import { CHAT_VARIABLE } from "../../constants";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { CHATS_COMMAND } from "../commands/chats-command";
import { systemNote } from "./system-note";

/**
 * Tells the agent the user's projects, each with its line and folder where it
 * has them, so a chat that is plainly part of one is filed under it and a chat
 * with a project stays where it is. Rendered only when it differs from the
 * last note, so the list is told once and again when a project changes.
 */
export function projectsModelNote({
  names,
  projects = names.map((name) => ({ name })),
}: SessionMessageDataPart.ProjectsDataPart) {
  if (projects.length === 0) {
    return systemNote`
      The user has no projects now.
    `;
  }
  return systemNote`
    ${["The user's projects:", ...projects.map(projectLine)].join("\n")}

    A chat takes on its project's instructions and folders, so file this one only while it has no project, and only when its work is plainly part of one of these: \`${CHATS_COMMAND.name} project '<project>' "$${CHAT_VARIABLE}"\`, and say so. A word shared with a project's name is not enough; when unsure, leave it unfiled. A chat that has a project stays there unless the user asks to move it, even when another fits better.
  `;
}

function projectLine({
  about,
  folder,
  name,
}: {
  about?: string;
  folder?: string;
  name: string;
}) {
  return `- "${name}"${about ? `: ${about}` : ""}${folder ? ` (folder \`${folder}\`)` : ""}`;
}
