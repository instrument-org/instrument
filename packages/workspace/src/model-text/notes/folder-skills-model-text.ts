import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { catalogXml } from "../../lib/skill-catalog";
import { TOOL_NAMES } from "../../tools/name";
import { systemNote } from "./system-note";

/**
 * Tells the agent the skills in the chat's folders, its project's and the
 * ones attached to it, in the catalog's own markup, and where the ones left
 * out to fit are. Rendered only when it differs from the last note, so a
 * chat is told again when a folder or its skills change.
 */
export function folderSkillsModelNote({
  more = [],
  shortened,
  skills,
}: SessionMessageDataPart.FolderSkillsDataPart): string {
  if (skills.length === 0 && more.length === 0) {
    return systemNote`
      This chat's folders have no skills now.
    `;
  }
  const lines = [
    `Skills in this chat's folders (its project's and the ones attached), beside the ones listed at its start. Load one with \`${TOOL_NAMES.loadSkill}\` by the exact name shown.`,
    catalogXml(skills),
    ...(shortened
      ? [
          `${shortened} description(s) were shortened to fit; a skill's full instructions come with loading it.`,
        ]
      : []),
    ...more.map(
      ({ count, folder }) =>
        `${count} more skill(s) in \`${folder}/\` were left out to fit: list that folder to see them; \`${TOOL_NAMES.loadSkill}\` takes each by the name of its own folder.`,
    ),
  ];
  return systemNote`
    ${lines.join("\n\n")}
  `;
}
