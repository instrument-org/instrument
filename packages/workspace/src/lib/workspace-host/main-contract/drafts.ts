import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

/** Drafts sent and let go of: the rows main serves the host, by their place in the config. */
export const draftsRows = rowTable<WorkspaceConfig>()({
  draftReleased: "notice",
  draftSent: "notice",
});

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
