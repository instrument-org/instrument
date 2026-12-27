/**
 * The name the action log keeps a change of the default model under, by the
 * person or by the app. Read back to tell which of them set the one an earlier
 * build kept in `preferences.json`, so logs already written hold it to this
 * spelling.
 */
export const DEFAULT_MODEL_SETTING = "Default model";

/** The same for the image model, which an earlier build kept in `image-model.json`. */
export const IMAGE_MODEL_SETTING = "Image model";

/** The same for the video model, which an earlier build kept in `video-model.json`. */
export const VIDEO_MODEL_SETTING = "Video model";
