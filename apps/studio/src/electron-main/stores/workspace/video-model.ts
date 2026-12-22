import { mediaModelStore } from "./media-model-store";

// `WORKSPACE_MACHINE_ENTRIES.videoModel`, which the store names without its
// extension.
const STORE = mediaModelStore({
  changed: "video-model.updated",
  key: "videoModelURI",
  name: "video-model",
});

/** The video model stored for the workspace, if one is. */
export const getVideoModelURI = STORE.get;
export const setVideoModelURI = STORE.set;
export const clearVideoModelURI = STORE.clear;
