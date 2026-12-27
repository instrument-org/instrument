import { type WorkspaceInput } from "../../workspace";
import { type FromMain } from "./from-main";

/**
 * Drafts sent and let go of, as the host tells main. A draft sent is
 * answered, since the turn its message starts waits for it; one let go of is
 * a notice.
 */
export function draftsFromMain({
  client,
}: FromMain): Pick<WorkspaceInput, "draftReleased" | "draftSent"> {
  return client.drafts;
}
