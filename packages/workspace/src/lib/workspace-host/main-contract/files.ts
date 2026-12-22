import { execFile } from "node:child_process";
import { type Stats } from "node:fs";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { z } from "zod";

import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FinderEntry, FinderEntrySchema } from "../../chat/finder-entries";
import { isRefusedFile } from "../../refused-files";
import { keptByNameOnly } from "../../workspace-files";
import { cloudServiceFrom } from "../main-state/files";
import { type FromMain } from "./from-main";
import { rowsFromMain } from "../crossing";
import { filesRows } from "../protocol";

/**
 * What of the Mac's own module (`instrument-mac.node`) the host calls: the
 * ones that answer a Promise of JSON as `FUNCTIONS` in the Mac bridge's
 * addon.m has them, and `isDataless`.
 */
interface MacModule {
  finderEntries(folder: string): Promise<string>;
  isDataless(file: string): boolean;
  promptOnScreen(): Promise<string>;
  resolveAlias(file: string): Promise<string>;
}

/**
 * The Mac's module at `modulePath`, loaded at its first use: null with no
 * path, as main has none off macOS, and where it fails to load.
 */
function macModuleAt(modulePath: string | undefined): () => MacModule | null {
  let module: MacModule | null | undefined;
  return () => {
    if (module === undefined) {
      try {
        // `as`: a native module's exports are untyped; its shape is
        // FUNCTIONS in the Mac bridge's addon.m.
        module =
          modulePath === undefined
            ? null
            : (createRequire(import.meta.url)(modulePath) as MacModule);
      } catch {
        module = null;
      }
    }
    return module;
  };
}

/** What a function of the module answers when it could not do what it was asked. */
const FailedSchema = z.object({ error: z.string() });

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
  const module = macModuleAt(modulePath);
  return (file, stats) => {
    if (modulePath === undefined || !keptByNameOnly(stats)) {
      return false;
    }
    return module()?.isDataless(file) ?? true;
  };
}

/**
 * What the Finder knows about a folder's entries beyond what `stat` says,
 * from the Mac's module at `modulePath`: none with no module, which leaves
 * the listing as `stat` has it, and the module's error where it could not
 * read the folder.
 */
function finderEntriesFrom(
  modulePath: string | undefined,
): (folder: string) => Promise<FinderEntry[]> {
  const module = macModuleAt(modulePath);
  return async (folder) => {
    const loaded = module();
    if (!loaded) {
      return [];
    }
    const answer = z
      .union([z.object({ entries: FinderEntrySchema.array() }), FailedSchema])
      .parse(JSON.parse(await loaded.finderEntries(folder)));
    if ("error" in answer) {
      throw new Error(answer.error);
    }
    return answer.entries;
  };
}

/**
 * Where a Finder alias leads, from the Mac's module at `modulePath`:
 * undefined for a path that is not an alias, one that leads nowhere, and
 * with no module.
 */
function resolveAliasFrom(
  modulePath: string | undefined,
): (file: string) => Promise<string | undefined> {
  const module = macModuleAt(modulePath);
  return async (file) => {
    const loaded = module();
    if (!loaded) {
      return undefined;
    }
    const answer = z
      .union([z.object({ path: z.string() }), FailedSchema])
      .parse(JSON.parse(await loaded.resolveAlias(file)));
    return "error" in answer ? undefined : answer.path;
  };
}

/**
 * Whether one of macOS's own permission prompts is on screen now, by the
 * window list, from the Mac's module at `modulePath`: false with no module
 * and where it could not say.
 */
function promptOnScreenFrom(
  modulePath: string | undefined,
): () => Promise<boolean> {
  const module = macModuleAt(modulePath);
  return async () => {
    const loaded = module();
    if (!loaded) {
      return false;
    }
    const answer = z
      .union([z.object({ onScreen: z.boolean() }), FailedSchema])
      .parse(JSON.parse(await loaded.promptOnScreen()));
    return "onScreen" in answer && answer.onScreen;
  };
}

const run = promisify(execFile);

/**
 * Asks the service syncing a folder to download a file it keeps by name
 * only, without reading it, through the launcher at `downloader`
 * (`download`); nothing with none, as main has none off macOS.
 */
function downloadRequest(
  downloader: string | undefined,
): (file: string) => Promise<void> {
  return async (file) => {
    if (downloader !== undefined) {
      await run(downloader, ["download", file]);
    }
  };
}

/**
 * The computer's files as main sees them, as the host reaches them through
 * main: the calls over the link, each where main has it, and the rest
 * answered in the host, each where main has it too: `cloudServiceOf` from
 * the host's copy of main's state; `isDataless`, `finderEntries`,
 * `macosPromptOnScreen` and `resolveAlias` from the Mac's module, which the
 * host loads from where main does (`HostStart.nativeModulePath`); `requestDownload` through the
 * launcher main names (`HostStart.downloader`); and `isRefusedFile` by the
 * rule main starts the host with (`HostStart.viewRule`).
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
  const { downloader, nativeModulePath, viewRule } = main.start;
  return {
    ...(cloud && { cloudServiceOf: cloudServiceFrom(main.state) }),
    ...(has.driveNames && { driveNames: rows.driveNames }),
    ...(has.ensureOutputFolderIcon && {
      ensureOutputFolderIcon: rows.ensureOutputFolderIcon,
    }),
    ...(has.finderEntries && {
      finderEntries: finderEntriesFrom(nativeModulePath),
    }),
    ...(has.isDataless && {
      isDataless: datalessCheck(nativeModulePath),
    }),
    ...(viewRule && {
      isRefusedFile: (hostPath: string) => isRefusedFile(hostPath, viewRule),
    }),
    ...(has.macAppAccess && { macAppAccess: rows.macAppAccess }),
    ...(has.macosPromptOnScreen && {
      macosPromptOnScreen: promptOnScreenFrom(nativeModulePath),
    }),
    ...(has.requestDownload && {
      requestDownload: downloadRequest(downloader),
    }),
    ...(has.resolveAlias && {
      resolveAlias: resolveAliasFrom(nativeModulePath),
    }),
  };
}
