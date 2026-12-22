import {
  clearVideoModelURI,
  getVideoModelURI,
  setVideoModelURI,
} from "@/electron-main/stores/workspace/video-model";
import {
  firstVideoModelURI,
  videoModelWords,
} from "@instrument-org/ai-gateway/electron";
import { VIDEO_MODEL_SETTING } from "@/shared/actions";

import { mediaModelSetting } from "./media-model-setting";

const SETTING = mediaModelSetting({
  firstURI: firstVideoModelURI,
  name: VIDEO_MODEL_SETTING,
  reset: "video-model.reset",
  store: {
    clear: clearVideoModelURI,
    get: getVideoModelURI,
    set: setVideoModelURI,
  },
  words: videoModelWords,
});

export const storeFirstVideoModel = SETTING.storeFirst;
export const videoModelURIForUse = SETTING.uriForUse;
export const effectiveVideoModelURI = SETTING.effectiveURI;
export const saveVideoModelAsPerson = SETTING.saveAsPerson;
export const forgetVideoModelOf = SETTING.forgetOf;
