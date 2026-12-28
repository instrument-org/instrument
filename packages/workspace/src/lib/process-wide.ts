import { type ProcessWide } from "./config-of-services";
import { type HostFiles } from "./host-files";
import { installMayKeepHistory } from "./may-keep-history";
import { installProgramsWithoutSandbox } from "./native-sandbox/programs-without-sandbox";
import { installMacosAccess } from "./permissions/macos-access";
import { installUnseenReporter } from "./reporter";
import { type PreferenceReads } from "./settings/preference-reads";
import { installFileChecks } from "./workspace-files";

/**
 * Installs what the whole process does alike, each where the code that uses
 * it is, since every look at a file, every line logged and every command would
 * otherwise carry it. Called as the
 * workspace starts (`startWorkspace`), and by a script or a test that has no
 * workspace of its own to start.
 */
export function installProcessWide({
  processWide,
  services: { files, preferences },
}: {
  processWide: ProcessWide;
  services: { files: HostFiles; preferences: PreferenceReads };
}): void {
  installFileChecks(files);
  installMacosAccess(files);
  installMayKeepHistory(preferences);
  installProgramsWithoutSandbox(processWide);
  installUnseenReporter(processWide);
}
