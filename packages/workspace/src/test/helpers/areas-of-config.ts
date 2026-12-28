import { pick } from "radashi";

import { type HostFiles } from "../../lib/host-files";
import { type HostedFeatures } from "../../lib/hosted-features";
import { type ModelAccess } from "../../lib/model-access/model-access";
import { type PersonData } from "../../lib/person-data";
import { type PreferenceReads } from "../../lib/settings/preference-reads";
import { type TabHost } from "../../lib/tab-host";
import { type WorkspacePlaces } from "../../lib/workspace-places";
import { type WorkspaceAreas } from "../../lib/workspace-services";
import { type WorkspaceTrash } from "../../lib/workspace-trash";
import { type WorkspaceConfig } from "../../types";

const FILES: readonly (keyof HostFiles)[] = Object.keys({
  cloudServiceOf: true,
  driveNames: true,
  ensureOutputFolderIcon: true,
  finderEntries: true,
  isDataless: true,
  isRefusedFile: true,
  macAppAccess: true,
  macosPromptOnScreen: true,
  requestDownload: true,
  resolveAlias: true,
} satisfies Record<keyof HostFiles, true>) as (keyof HostFiles)[];
const HOSTED: readonly (keyof HostedFeatures)[] = Object.keys({
  hostedLimiter: true,
  isHostedFeatureAvailable: true,
  isPlatformSearchForEveryModel: true,
  webSearch: true,
} satisfies Record<keyof HostedFeatures, true>) as (keyof HostedFeatures)[];
const MODELS: readonly (keyof ModelAccess)[] = Object.keys({
  accountState: true,
  allAIProviderConfigs: true,
  claudeAccount: true,
  defaultModelURI: true,
  disabledProviderConfigIds: true,
  getAIProviderConfigs: true,
  getUser: true,
  imageModelCache: true,
  imageModelURI: true,
  keyFiles: true,
  modelCache: true,
  modelRoutes: true,
  planSignIns: true,
  platformSearchRequest: true,
  refreshExpiredCredentials: true,
  replaceRefusedCredential: true,
  storedModelRoutes: true,
  videoModelCache: true,
  videoModelURI: true,
} satisfies Record<keyof ModelAccess, true>) as (keyof ModelAccess)[];
const PERSON_DATA: readonly (keyof PersonData)[] = Object.keys({
  approximateLocation: true,
  bookmarks: true,
  browserHasSiteData: true,
  readBrowserSites: true,
  readPersonHistory: true,
} satisfies Record<keyof PersonData, true>) as (keyof PersonData)[];
const PREFERENCES: readonly (keyof PreferenceReads)[] = Object.keys({
  appSettings: true,
  isFeatureOn: true,
  mayKeepHistory: true,
  mayOfferFeedback: true,
  mayShareActions: true,
  programsWithoutSandbox: true,
} satisfies Record<keyof PreferenceReads, true>) as (keyof PreferenceReads)[];
const TAB_HOST: readonly (keyof TabHost)[] = Object.keys({
  guideStepOf: true,
  pages: true,
  tablessPages: true,
  tabs: true,
  windowCamera: true,
} satisfies Record<keyof TabHost, true>) as (keyof TabHost)[];
const TRASH: readonly (keyof WorkspaceTrash)[] = Object.keys({
  putBackFromTrash: true,
  trashItem: true,
  trashItemUndoably: true,
} satisfies Record<keyof WorkspaceTrash, true>) as (keyof WorkspaceTrash)[];

/**
 * The services a flat config is built of, each area with the members the
 * config has, for a test or a script that makes its config whole: the
 * reverse of `servicesAsConfig`.
 */
export function areasOfConfig(
  config: Omit<WorkspaceConfig, keyof WorkspacePlaces>,
): WorkspaceAreas {
  const { appUse, macIconStyle } = config;
  return {
    apps:
      appUse || macIconStyle
        ? { ...config.apps, appUse, macIconStyle }
        : config.apps,
    browser: config.browser,
    files: pick(config, FILES),
    hosted: pick(config, HOSTED),
    models: pick(config, MODELS),
    personData: pick(config, PERSON_DATA),
    preferences: pick(config, PREFERENCES),
    printing: config.printing,
    tabHost: pick(config, TAB_HOST),
    trash: pick(config, TRASH),
  };
}
