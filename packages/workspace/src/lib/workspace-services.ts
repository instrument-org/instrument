import type { BrowserConfig, WorkspaceAppsConfig } from "../types";
import type { HostFiles } from "./host-files";
import type { HostedFeatures } from "./hosted-features";
import type { ModelAccess } from "./model-access/model-access";
import type { PersonData } from "./person-data";
import type { WorkspacePrinting } from "./printing/workspace-printing";
import type { PreferenceReads } from "./settings/preference-reads";
import type { TabHost } from "./tab-host";
import type { Workspace } from "./workspace";
import type { WorkspaceTrash } from "./workspace-trash";

/**
 * What the workspace can do beyond its own files. Only entries take this
 * whole; everything below takes the members it uses. Many a member reads
 * what stands now, so an area is passed on as it is and read at each use.
 */
export interface WorkspaceServices {
  apps: WorkspaceAppsConfig;
  browser: BrowserConfig;
  files: HostFiles;
  hosted: HostedFeatures;
  models: ModelAccess;
  personData: PersonData;
  preferences: PreferenceReads;
  /** Absent where no app is behind the workspace. */
  printing?: WorkspacePrinting;
  tabHost: TabHost;
  trash: WorkspaceTrash;
  workspace: Workspace;
}

/** The services a process builds before its workspace, which the workspace adds itself to. */
export type WorkspaceAreas = Omit<WorkspaceServices, "workspace">;

/**
 * The areas a process that runs the workspace on its own gives it (an eval,
 * a script), each area with nothing required left empty where not given.
 */
export function servicesOf(
  given: Partial<WorkspaceAreas> &
    Pick<
      WorkspaceAreas,
      "apps" | "browser" | "hosted" | "models" | "preferences" | "trash"
    >,
): WorkspaceAreas {
  return { files: {}, personData: {}, tabHost: {}, ...given };
}
