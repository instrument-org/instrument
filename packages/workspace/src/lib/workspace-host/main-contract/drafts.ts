import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain } from "../crossing";
import { draftsRows } from "../protocol";

/**
 * Drafts sent and let go of, as the host tells main: notices on the link's
 * one lane, so main settles a draft in the order the host said it.
 */
export function draftsFromMain({
  config,
  say,
}: FromMain): Pick<WorkspaceInput, "draftReleased" | "draftSent"> {
  return rowsFromMain<WorkspaceConfig, typeof draftsRows>(
    draftsRows,
    config,
    say,
  );
}
