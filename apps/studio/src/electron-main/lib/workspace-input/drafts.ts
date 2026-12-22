import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { applyDraftOpsInMain } from "@/electron-main/drafts/serve-drafts";

/** What a chat tells the drafts main keeps, as it sends or lets go of one. */
export function draftsInput(): Pick<
  WorkspaceInput,
  "draftReleased" | "draftSent"
> {
  return {
    draftSent: ({ carried, draftId, messageId }) => {
      applyDraftOpsInMain([{ carried, id: draftId, messageId, type: "sent" }]);
    },
    draftReleased: (draftId) => {
      applyDraftOpsInMain([{ id: draftId, type: "release" }]);
    },
  };
}
