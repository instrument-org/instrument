import { CHAT_VARIABLE } from "../../constants";
import { listProjects } from "../../lib/chat/projects";
import { CHATS_COMMAND } from "../commands/chats-command";

/**
 * The user's projects by name, as the session starts, so a chat about one of
 * them is filed under it rather than the agent proposing a project that
 * already exists. Nothing when there are none. A startup snapshot like the
 * rest of the context: `instrument projects list` is the ground truth.
 */
export async function buildProjectsContextText(): Promise<string | undefined> {
  const names = (await listProjects())
    .filter((project) => project.retired !== true)
    .map((project) => project.name);
  return renderProjectsContext(names);
}

function renderProjectsContext(names: readonly string[]): string | undefined {
  if (names.length === 0) {
    return undefined;
  }
  return `The user's projects when this session started: ${names.map((name) => `"${name}"`).join(", ")}. When this chat's work belongs to one of them, file it there with \`${CHATS_COMMAND.name} project '<project>' "$${CHAT_VARIABLE}"\` and say so, rather than proposing a new project.`;
}
