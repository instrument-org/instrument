import { type HostFiles } from "./host-files";
import { installMayKeepHistory } from "./may-keep-history";
import { type PreferenceReads } from "./settings/preference-reads";
import { installFileChecks } from "./workspace-files";

/**
 * Installs what the whole process does alike, each where the code that uses
 * it is, since every look at a file and every line logged would otherwise
 * carry it. Called as the
 * workspace starts (`startWorkspace`), and by a script or a test that has no
 * workspace of its own to start.
 */
export function installProcessWide({
  services: { files, preferences },
}: {
  services: { files: HostFiles; preferences: PreferenceReads };
}): void {
  installFileChecks(files);
  installMayKeepHistory(preferences);
}
