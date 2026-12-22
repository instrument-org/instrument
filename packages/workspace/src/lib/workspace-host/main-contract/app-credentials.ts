import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The apps' connections, keys and sign-ins: the rows main serves the host, by their place in the config (S6-prefs-credentials). */
export const appCredentialsRows = rowTable<WorkspaceConfig>()({});

/** The apps' connections, keys and sign-ins, as the host reaches them through main (S6-prefs-credentials). */
export function appCredentialsFromMain(
  _main: FromMain,
): Pick<WorkspaceInput, "apps"> {
  return {
    apps: notServedYetGroup("apps"),
  };
}
