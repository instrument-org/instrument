import { CHAT_VARIABLE } from "../../constants";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { CHATS_COMMAND } from "../commands/chats-command";
import { systemNote } from "./system-note";

/**
 * Tells the agent the user's projects by name, so a chat about one of them
 * is filed under it rather than the agent proposing a project that already
 * exists. Rendered only when it differs from the last note, so the list is
 * told once and again when a project is added, renamed or removed.
 */
export function projectsModelNote({
  names,
}: SessionMessageDataPart.ProjectsDataPart) {
  if (names.length === 0) {
    return systemNote`
      The user has no projects now.
    `;
  }
  return systemNote`
    The user's projects: ${names.map((name) => `"${name}"`).join(", ")}. When this chat's work belongs to one of them, file it there with \`${CHATS_COMMAND.name} project '<project>' "$${CHAT_VARIABLE}"\` and say so, rather than proposing a new project.
  `;
}
