import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { neutralizeTags, systemNote } from "./system-note";

export function workspaceInstructionsModelNote({
  file,
  instructions,
  notAtHand,
}: SessionMessageDataPart.WorkspaceInstructionsDataPart): string {
  if (notAtHand) {
    return systemNote`The workspace instructions in \`${file}\` are still downloading from the cloud and could not be read for this message. Keep following the previous workspace instructions, if any. If they could matter to this request, tell the user you couldn't read them yet.`;
  }
  if (!instructions) {
    return systemNote`The workspace instructions in \`${file}\` are empty or removed. Stop applying the previous workspace instructions.`;
  }
  return systemNote`The user's standing instructions for every chat and task in this workspace, from \`${file}\`. This snapshot replaces the previous workspace instructions. Follow them for this work; project instructions are more specific, and the user's direct requests take precedence.
<workspace_instructions>
${neutralizeTags(instructions, ["workspace_instructions"])}
</workspace_instructions>`;
}
