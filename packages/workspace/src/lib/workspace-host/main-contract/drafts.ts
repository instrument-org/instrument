import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** Drafts sent and let go of: the rows main serves the host, by their place in the config (S9-telemetry-logs). */
export const draftsRows = rowTable<WorkspaceConfig>()({});

/** Drafts sent and let go of, as the host reaches them through main (S9-telemetry-logs). */
export function draftsFromMain(
  _main: FromMain,
): Pick<WorkspaceInput, "draftReleased" | "draftSent"> {
  return {
    draftReleased: notServedYet("draftReleased"),
    draftSent: notServedYet("draftSent"),
  };
}
