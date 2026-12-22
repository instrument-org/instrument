import { publisher } from "@/electron-main/rpc/publisher";
import {
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  connectionName,
} from "@instrument-org/ai-gateway/electron";
import { modelWords } from "@instrument-org/workspace/electron";

import { recordPersonAction } from "./actions";
import { getAIProviderConfigs } from "./get-ai-provider-configs";

/**
 * One setting that names the model a kind of media is made with (Settings ›
 * Image model, Settings › Video model): picked by the app from what is
 * connected until the person picks one.
 */
export function mediaModelSetting({
  firstURI,
  name,
  reset,
  store,
  words,
}: {
  /** The model the app picks from the connections there are. */
  firstURI: (
    configs: AIGatewayProviderConfig.Type[],
  ) => AIGatewayModelURI.Type | undefined;
  /** The name the action log keeps a change of it under. */
  name: string;
  /** What is published when it is cleared with the connection it was on. */
  reset: "image-model.reset" | "video-model.reset";
  store: {
    clear: () => void;
    get: () => AIGatewayModelURI.Type | undefined;
    set: (modelURI: AIGatewayModelURI.Type) => void;
  };
  words: (
    modelURI: AIGatewayModelURI.Type,
    configs: AIGatewayProviderConfig.Type[],
  ) => { connection: string; model: string };
}) {
  const namesOf = (
    modelURI: AIGatewayModelURI.Type,
    configs: AIGatewayProviderConfig.Type[],
  ) => {
    const { connection, model } = words(modelURI, configs);
    return { connection, model };
  };

  /**
   * Stores the model the app picks from what is connected, with none stored:
   * the first time one is needed, and at launch. Once one is stored, only
   * the person moves it. The action log keeps it as the app's change.
   */
  const storeFirst = (): AIGatewayModelURI.Type | undefined => {
    const stored = store.get();
    if (stored !== undefined) {
      return stored;
    }
    const picked = firstURI(getAIProviderConfigs());
    if (picked !== undefined) {
      store.set(picked);
      recordPersonAction({
        by: "app",
        kind: "setting",
        name,
        value: modelWords(picked),
      });
    }
    return picked;
  };

  return {
    /**
     * The model Settings shows: the stored one, or with none stored, the one
     * the next use would store, left unstored.
     */
    effectiveURI: (): AIGatewayModelURI.Type | undefined =>
      store.get() ?? firstURI(getAIProviderConfigs()),
    /**
     * Clears the model when the connection it is on is removed, and says so
     * with the one the next use would set in its place. Called once the
     * connection is gone. A connection only signed out keeps the pick.
     */
    forgetOf: (
      removed: Pick<
        AIGatewayProviderConfig.Type,
        "displayName" | "id" | "type"
      >,
    ): void => {
      const stored = store.get();
      const parsed = stored && AIGatewayModelURI.parse(stored);
      if (
        !parsed ||
        !parsed.ok ||
        parsed.value.params.providerConfigId !== removed.id
      ) {
        return;
      }
      store.clear();
      const configs = getAIProviderConfigs();
      const fallback = firstURI(configs);
      publisher.publish(reset, {
        fallback:
          fallback === undefined
            ? null
            : { ...namesOf(fallback, configs), uri: fallback },
        removed: {
          connection: connectionName(removed),
          model: namesOf(stored, configs).model,
        },
      });
    },
    /** Saves the model the person picked, and answers whether that changed it. */
    saveAsPerson: (modelURI: AIGatewayModelURI.Type): boolean => {
      if (store.get() === modelURI) {
        return false;
      }
      store.set(modelURI);
      return true;
    },
    storeFirst,
    /**
     * The model a chat makes its next one with, as `WorkspaceConfig` hands
     * it over: the stored one, or the app's first pick, stored now.
     */
    uriForUse: (): Promise<AIGatewayModelURI.Type | undefined> =>
      Promise.resolve(storeFirst()),
  };
}
