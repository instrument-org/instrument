import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The computer's files as main sees them: the rows main serves the host, by their place in the config (S7-files-trash). */
export const filesRows = rowTable<WorkspaceConfig>()({});

/** The computer's files as main sees them, as the host reaches them through main (S7-files-trash). */
export function filesFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  | "cloudServiceOf"
  | "driveNames"
  | "ensureOutputFolderIcon"
  | "finderEntries"
  | "isDataless"
  | "isRefusedFile"
  | "macAppAccess"
  | "macosPromptOnScreen"
  | "requestDownload"
  | "resolveAlias"
> {
  return {
    cloudServiceOf: notServedYet("cloudServiceOf"),
    driveNames: notServedYet("driveNames"),
    ensureOutputFolderIcon: notServedYet("ensureOutputFolderIcon"),
    finderEntries: notServedYet("finderEntries"),
    isDataless: notServedYet("isDataless"),
    isRefusedFile: notServedYet("isRefusedFile"),
    macAppAccess: notServedYet("macAppAccess"),
    macosPromptOnScreen: notServedYet("macosPromptOnScreen"),
    requestDownload: notServedYet("requestDownload"),
    resolveAlias: notServedYet("resolveAlias"),
  };
}
