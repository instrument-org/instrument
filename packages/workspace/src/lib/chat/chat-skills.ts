import { type ChatId } from "../../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { WINDOW_ID } from "../../schemas/window-id";
import { chatReach } from "../permissions/chat-rules";
import { pathExists } from "../path-exists";
import { reachOf } from "../permissions/rules";
import {
  findSkills,
  folderSkillSources,
  getSkillSources,
  type SkillInfo,
} from "../skills";
import { projectFolderPaths } from "./folder-reach";
import { chatGrants } from "./grants";
import { type WorkspacePlaces } from "../workspace-places";

/**
 * Every skill a chat can load: the ones on this computer
 * (`getSkillSources`) and the ones in its folders (`chatFolderSkills`).
 */
export async function chatSkills(
  chatId: ChatId | undefined,
  places: Pick<WorkspacePlaces, "registryDir" | "rootDir" | "systemSkillsDir">,
): Promise<SkillInfo[]> {
  const { readable, sources } = await chatSkillSources(chatId);
  const all = await findSkills([...getSkillSources(places), ...sources]);
  return all.filter((skill) => skill.source !== "folder" || readable(skill));
}

/**
 * The skills in a chat's folders alone: the folders of the project it is
 * filed under, its primary folder first, then the folders attached to it,
 * each read where it keeps skills of its own (`FOLDER_SKILL_DIRS`). A
 * skills folder the chat may not read, or a skill linked from one, is left
 * out, as is a skill its author kept from the model.
 */
export async function chatFolderSkills(
  chatId: ChatId | undefined,
): Promise<SkillInfo[]> {
  const { readable, sources } = await chatSkillSources(chatId);
  if (sources.length === 0) {
    return [];
  }
  return (await findSkills(sources)).filter(readable);
}

async function chatSkillSources(chatId: ChatId | undefined) {
  const none = { readable: () => false, sources: [] };
  if (chatId === undefined || chatId === WINDOW_ID) {
    return none;
  }
  const [project, grants] = await Promise.all([
    projectFolderPaths(chatId),
    chatGrants(chatId),
  ]);
  // A folder attached once and since removed takes no name from one there.
  const attached = await Promise.all(
    grants
      .filter((grant) => grant.kind !== "file")
      .map(async ({ path }) => ((await pathExists(path)) ? [path] : [])),
  );
  const folders = [
    ...project.paths.map((folder) => AbsolutePathSchema.parse(folder)),
    ...attached.flat(),
  ];
  if (folders.length === 0) {
    return none;
  }
  const { rules } = await chatReach(chatId);
  const canRead = (dir: AbsolutePath) =>
    reachOf(rules, dir, "read").level === "allow";
  return {
    // Where a skill really is, which a link in a folder can put elsewhere.
    readable: (skill: SkillInfo) => canRead(skill.skillDir),
    sources: folderSkillSources(folders, canRead),
  };
}
