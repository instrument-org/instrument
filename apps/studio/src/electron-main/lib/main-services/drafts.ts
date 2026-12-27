import { type DraftsService } from "@instrument-org/workspace/workspace-host-protocol";

import { applyDraftOpsInMain } from "@/electron-main/drafts/serve-drafts";

/** What a chat tells the drafts main keeps, as it sends or lets go of one. */
export function draftsService(): DraftsService {
  return {
    draftSent: ({ carried, draftId, messageId }) => {
      applyDraftOpsInMain([{ carried, id: draftId, messageId, type: "sent" }]);
      return Promise.resolve();
    },
    draftReleased: (draftId) => {
      applyDraftOpsInMain([{ id: draftId, type: "release" }]);
    },
  };
}
