import { displayLocaleFor } from "@/shared/display-locale";
import { windowApi } from "@/shared/window-api";

/** The locale this window formats dates and numbers in (`displayLocaleFor`). */
export const displayLocale = displayLocaleFor(windowApi()?.systemRegion);
