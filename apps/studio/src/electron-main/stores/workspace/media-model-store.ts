import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/** Loose, so a key a later build adds survives this one's write. */
const MediaModelStoreSchema = z.looseObject({});

/**
 * The model every chat in the workspace makes one kind of media with on this
 * computer: a file of its own in the workspace's machine folder.
 */
export function mediaModelStore({
  changed,
  key,
  name,
}: {
  /** What is published each time it changes. */
  changed: "image-model.updated" | "video-model.updated";
  /** The key the model is kept under in the file. */
  key: string;
  /** The file, without its extension. */
  name: string;
}) {
  const opened = defineStore(
    () => ({
      cwd: workspaceMachineDir(),
      name,
      schema: MediaModelStoreSchema,
    }),
    (store) => {
      store.onDidAnyChange(() => {
        publisher.publish(changed, null);
      });
    },
  );

  return {
    clear: (): void => {
      opened().delete(key);
    },
    get: (): AIGatewayModelURI.Type | undefined => {
      return AIGatewayModelURI.Schema.safeParse(opened().get(key)).data;
    },
    set: (modelURI: AIGatewayModelURI.Type): void => {
      opened().set(key, modelURI);
    },
  };
}
