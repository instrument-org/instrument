import {
  clearImageModelURI,
  getImageModelURI,
  setImageModelURI,
} from "@/electron-main/stores/workspace/image-model";
import {
  firstImageModelURI,
  imageModelWords,
} from "@instrument-org/ai-gateway/electron";
import { IMAGE_MODEL_SETTING } from "@/shared/actions";

import { mediaModelSetting } from "./media-model-setting";

const SETTING = mediaModelSetting({
  firstURI: firstImageModelURI,
  name: IMAGE_MODEL_SETTING,
  reset: "image-model.reset",
  store: {
    clear: clearImageModelURI,
    get: getImageModelURI,
    set: setImageModelURI,
  },
  words: imageModelWords,
});

export const storeFirstImageModel = SETTING.storeFirst;
export const imageModelURIForUse = SETTING.uriForUse;
export const effectiveImageModelURI = SETTING.effectiveURI;
export const saveImageModelAsPerson = SETTING.saveAsPerson;
export const forgetImageModelOf = SETTING.forgetOf;
