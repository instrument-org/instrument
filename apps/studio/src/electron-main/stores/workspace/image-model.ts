import { mediaModelStore } from "./media-model-store";

// `WORKSPACE_MACHINE_ENTRIES.imageModel`, which the store names without its
// extension.
const STORE = mediaModelStore({
  changed: "image-model.updated",
  key: "imageModelURI",
  name: "image-model",
});

/** The image model stored for the workspace, if one is. */
export const getImageModelURI = STORE.get;
export const setImageModelURI = STORE.set;
export const clearImageModelURI = STORE.clear;
