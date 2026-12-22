import { type Stats } from "node:fs";
import { createRequire } from "node:module";

import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { isRefusedFile } from "../../refused-files";
import { keptByNameOnly } from "../../workspace-files";
import { hostStart } from "../host-start";
import { cloudServiceFrom } from "../main-state/files";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "./rows";

/** The computer's files as main sees them: the rows main serves the host, by their place in the config. */
export const filesRows = rowTable<WorkspaceConfig>()({
  driveNames: "call",
  ensureOutputFolderIcon: "call",
  finderEntries: "call",
  macAppAccess: "call",
  macosPromptOnScreen: "call",
  requestDownload: "call",
  resolveAlias: "call",
});

/** What of the Mac's own module (`instrument-mac.node`) the host calls. */
interface MacModule {
  isDataless(file: string): boolean;
}

/**
 * Whether a file is on this computer by name only, answered in the host as
 * main answers it: a file with contents and no blocks on disk, whose own
 * flag the Mac's module at `modulePath` reads. With no module, as main has
 * none, no file is; where the module is there and fails to load, the
 * block count alone tells (`keptByNameOnly`).
 */
export function datalessCheck(
  modulePath: string | undefined,
): (file: string, stats: Stats) => boolean {
  let module: MacModule | null | undefined;
  return (file, stats) => {
    if (modulePath === undefined || !keptByNameOnly(stats)) {
      return false;
    }
    if (module === undefined) {
      try {
        // `as`: a native module's exports are untyped; its shape is
        // FUNCTIONS in the Mac bridge's addon.m.
        module = createRequire(import.meta.url)(modulePath) as MacModule;
      } catch {
        module = null;
      }
    }
    return module ? module.isDataless(file) : true;
  };
}

/**
 * The computer's files as main sees them, as the host reaches them through
 * main: the calls over the link, each where main has it, and the cloud
 * checks answered in the host, `cloudServiceOf` from the host's copy of
 * main's state and `isDataless` from the Mac's module, which the host loads
 * from where main does (`HostStart.nativeModulePath`), and `isRefusedFile`
 * by the rule main starts the host with (`HostStart.viewRule`).
 */
export function filesFromMain(
  main: FromMain,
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
  const rows = rowsFromMain<WorkspaceConfig, typeof filesRows>(
    filesRows,
    main.config,
    main.say,
  );
  const { cloud, has } = main.state.current().files;
  const { viewRule } = main.start;
  return {
    ...(cloud && { cloudServiceOf: cloudServiceFrom(main.state) }),
    ...(has.driveNames && { driveNames: rows.driveNames }),
    ...(has.ensureOutputFolderIcon && {
      ensureOutputFolderIcon: rows.ensureOutputFolderIcon,
    }),
    ...(has.finderEntries && { finderEntries: rows.finderEntries }),
    ...(has.isDataless && {
      isDataless: datalessCheck(hostStart()?.nativeModulePath),
    }),
    ...(viewRule && {
      isRefusedFile: (hostPath: string) => isRefusedFile(hostPath, viewRule),
    }),
    ...(has.macAppAccess && { macAppAccess: rows.macAppAccess }),
    ...(has.macosPromptOnScreen && {
      macosPromptOnScreen: rows.macosPromptOnScreen,
    }),
    ...(has.requestDownload && { requestDownload: rows.requestDownload }),
    ...(has.resolveAlias && { resolveAlias: rows.resolveAlias }),
  };
}
