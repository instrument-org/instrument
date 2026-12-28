import { type HostFiles } from "../host-files";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";

/** What this process asks macOS about the person's permissions with. */
type MacosAccess = Pick<HostFiles, "macAppAccess" | "macosPromptOnScreen">;

let installed: MacosAccess | undefined;

/**
 * Installs how this process asks macOS where it stands on an app and whether
 * its prompt is on screen (`macos.ts`). Answers a function that puts back
 * the one installed before, for a test that installs its own.
 */
export function installMacosAccess(files: MacosAccess): () => void {
  const before = installed;
  installed = files;
  return () => {
    installed = before;
  };
}

/** What this process asks macOS with. Throws before it is installed. */
export function macosAccess(): MacosAccess {
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  return installed;
}
