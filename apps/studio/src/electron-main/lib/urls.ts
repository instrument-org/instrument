import { type StudioPath } from "@/shared/studio-path";
import { is } from "@electron-toolkit/utils";

import { rendererBaseURL } from "./renderer-host";

export function studioURL(pathname: StudioPath) {
  return createBaseURL("../renderer/index.html", pathname);
}

/**
 * The app's page as the window out of sight that mounts pages loads it
 * (`page-host.ts`), which draws no route: the hash only tells it apart from an
 * app window's, for a script driving the app.
 */
export function pageHostURL() {
  return createBaseURL("../renderer/index.html", "/page-host");
}

function createBaseURL(rendererPath: string, hash = "") {
  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    const baseUrl = new URL(process.env.ELECTRON_RENDERER_URL);
    baseUrl.pathname = rendererPath;
    baseUrl.hash = hash;
    return baseUrl.toString();
  } else {
    const baseUrl = new URL("index.html", rendererBaseURL());
    baseUrl.hash = hash;
    return baseUrl.toString();
  }
}
