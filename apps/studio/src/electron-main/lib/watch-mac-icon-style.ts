import { publisher } from "@/electron-main/rpc/publisher";
import { app, nativeTheme, systemPreferences } from "electron";

import { dropRestyledIcons } from "./file-open-target";

/**
 * Has Mac apps' icons rendered again, and the lists that show them sent
 * again, once macOS restyles icons (`macIconStyle`). macOS announces a new
 * style or tint, and dark mode comes through the theme; a new accent color
 * is announced by neither, so a window coming to the front checks as well.
 */
export function watchMacIconStyle() {
  if (process.platform !== "darwin") {
    return;
  }
  const check = () => {
    void dropRestyledIcons().then((dropped) => {
      if (dropped) {
        publisher.publish("apps.mac-icons-restyled", null);
      }
    });
  };
  systemPreferences.subscribeWorkspaceNotification(
    "NSWorkspaceIconAppearanceConfigurationDidChangeNotification",
    check,
  );
  nativeTheme.on("updated", check);
  app.on("browser-window-focus", check);
}
