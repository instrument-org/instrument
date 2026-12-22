import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The model connections, credentials and caches: the rows main serves the host, by their place in the config (S4-models). */
export const modelsRows = rowTable<WorkspaceConfig>()({});

/** The model connections, credentials and caches, as the host reaches them through main (S4-models). */
export function modelsFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  | "defaultModelURI"
  | "getAIProviderConfigs"
  | "getUser"
  | "imageModelCache"
  | "imageModelURI"
  | "modelCache"
  | "modelRoutes"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "videoModelCache"
  | "videoModelURI"
  | "webSearch"
> {
  return {
    defaultModelURI: notServedYet("defaultModelURI"),
    getAIProviderConfigs: notServedYet("getAIProviderConfigs"),
    getUser: notServedYet("getUser"),
    imageModelCache: notServedYetGroup("imageModelCache"),
    imageModelURI: notServedYet("imageModelURI"),
    modelCache: notServedYetGroup("modelCache"),
    modelRoutes: notServedYetGroup("modelRoutes"),
    refreshExpiredCredentials: notServedYet("refreshExpiredCredentials"),
    replaceRefusedCredential: notServedYet("replaceRefusedCredential"),
    videoModelCache: notServedYetGroup("videoModelCache"),
    videoModelURI: notServedYet("videoModelURI"),
    webSearch: notServedYet("webSearch"),
  };
}
