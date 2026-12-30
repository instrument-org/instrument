import { type ChatId } from "../../schemas/chat-id";
import { chatTitle } from "../chat-info";
import { pathIsWithin } from "../path-is-within";
import { chatDir } from "../record-folders";
import { workDir } from "../work-dir";
import { workspacePlaces } from "../workspace-places";
import { filedProject, filedProjectFolder } from "./folder-reach";
import { outputFolderPath } from "./output-folder";

/** Where one chat's things are on this computer, for telling another agent or a developer about it. */
export interface ChatPlaces {
  id: ChatId;
  /** The person's Instrument folder, when the workspace is one they picked. */
  instrumentFolder?: string;
  /**
   * The project the chat is filed under, and its folder where that is on
   * this computer.
   */
  project?: { folder?: string; name: string };
  recordsFolder: string;
  title: string;
  workFolder: string;
}

/** Reads where a chat's things are. */
export async function chatPlaces(id: ChatId): Promise<ChatPlaces> {
  const records = chatDir(id);
  const { rootDir } = workspacePlaces();
  // A workspace kept in the app's own data is no folder the person opens,
  // and none of its folders is any use to name.
  const instrumentFolder = pathIsWithin(rootDir, outputFolderPath())
    ? rootDir
    : undefined;
  const project = await filedProject(id);
  const folder = project ? await filedProjectFolder(id) : undefined;
  return {
    id,
    instrumentFolder,
    project:
      project === undefined
        ? undefined
        : { ...(folder === undefined ? {} : { folder }), name: project.name },
    recordsFolder: records,
    title: (await chatTitle(id)) ?? "Untitled",
    workFolder: workDir(id),
  };
}
