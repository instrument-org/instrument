import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

/**
 * The image model every chat in the workspace makes images with on this
 * computer, in `WORKSPACE_MACHINE_ENTRIES.imageModel`. Loose, so a key a
 * later build adds survives this one's write.
 */
const ImageModelStoreSchema = z.looseObject({
  imageModelURI: AIGatewayModelURI.Schema.optional().catch(undefined),
});

type ImageModelStore = z.output<typeof ImageModelStoreSchema>;

let STORE: null | Store<ImageModelStore> = null;

function getImageModelStore(): Store<ImageModelStore> {
  if (STORE === null) {
    const defaults = ImageModelStoreSchema.parse({});
    STORE = new Store<ImageModelStore>({
      cwd: workspaceMachineDir(),
      defaults,
      deserialize: (value) => {
        const parsed = ImageModelStoreSchema.safeParse(storeJson(value));
        if (parsed.success) {
          return parsed.data;
        }
        logger.error("Failed to parse the image model", parsed.error);
        return defaults;
      },
      // `WORKSPACE_MACHINE_ENTRIES.imageModel`, which the store names
      // without its extension.
      name: "image-model",
    });
    STORE.onDidAnyChange(() => {
      publisher.publish("image-model.updated", null);
    });
  }
  return STORE;
}

/** The image model stored for the workspace, if one is. */
export function getImageModelURI(): AIGatewayModelURI.Type | undefined {
  return getImageModelStore().get("imageModelURI");
}

export function setImageModelURI(modelURI: AIGatewayModelURI.Type): void {
  getImageModelStore().set("imageModelURI", modelURI);
}

export function clearImageModelURI(): void {
  getImageModelStore().delete("imageModelURI");
}
