import { type HostFiles } from "./host-files";
import { installFileChecks } from "./workspace-files";

/**
 * Installs what the whole process does alike, each where the code that uses
 * it is, since every look at a file would otherwise carry it. Called as the
 * workspace starts (`startWorkspace`), and by a script or a test that has no
 * workspace of its own to start.
 */
export function installProcessWide({
  services: { files },
}: {
  services: { files: HostFiles };
}): void {
  installFileChecks(files);
}
