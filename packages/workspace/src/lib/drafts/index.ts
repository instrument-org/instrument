/**
 * The drafts in a workspace, as the folder a person opens holds them: the
 * format (`draft-file.ts`), the folder (`draft-folder.ts`) and the steps a
 * send is made of (`send.ts`).
 *
 * Its own package entry, `@instrument-org/workspace/drafts`, because the
 * app's main process owns the drafts the windows keep and reads and writes
 * them before the workspace is up. What a launch does with them (`boot.ts`,
 * and `settleSentDrafts`, which reads the chats' records) is handed over
 * through the `upgrade` entry with the rest of the launch's sweeps.
 */

export { DRAFT_FILE_NAME } from "../../constants";
export {
  contextEntryOf,
  contextLineOf,
  type DraftContextEntry,
  pastedFileOf,
} from "./context-line";
export {
  type DraftFile,
  isDraftFileName,
  isEmptyDraft,
  parseDraftFile,
  renderDraftFile,
} from "./draft-file";
export { renameWhenAllowed } from "../json-record-file";
export { isSystemClutter } from "../system-clutter";
export { removeSentFromDraft } from "./send-from-folder";
export {
  draftFolderItems,
  type DraftOnDisk,
  draftsFolderDir,
  makeDraftFolder,
  draftFolderItemAt,
  namedByOtherDrafts,
  ownsDraftFolder,
  readDrafts,
  removeDraft,
  removeUnfinished,
  trashLeftInDraft,
  unfinishedPath,
  writeDraftFile,
} from "./draft-folder";
