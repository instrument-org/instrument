import { type WorkspaceInput } from "../../../machines/workspace";
import { type FromMain } from "./from-main";

/**
 * Drafts sent and let go of, as the host tells main: notices on the link's
 * one lane, so main settles a draft in the order the host said it.
 */
export function draftsFromMain({
  client,
}: FromMain): Pick<WorkspaceInput, "draftReleased" | "draftSent"> {
  return client.drafts;
}
