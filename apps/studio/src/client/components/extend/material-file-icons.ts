// Material Icon Theme's file icons, for the types Studio's own set draws as a
// blank page, and for the few where Material's is the better icon. They load
// as a chunk of their own after the first render, since there are hundreds of
// them; until then those files show the blank page.
import { useSyncExternalStore } from "react";

type MaterialFileIcons = typeof import("./material-file-icons.gen");

/** Types Studio's set has an icon for, drawn with Material's brand mark instead. */
const PREFERRED_EXTENSIONS = new Set(["ai", "fig", "psd", "sketch"]);

let loaded: MaterialFileIcons | undefined;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();

/** Starts loading the icons once; a failed load can be started again. */
export function loadMaterialFileIcons() {
  loading ??= import("./material-file-icons.gen").then(
    (icons) => {
      loaded = icons;
      for (const listener of listeners) listener();
    },
    () => {
      loading = undefined;
    },
  );
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The icons' sprite once loaded, rendering again when it arrives. */
export function useMaterialFileIconSprite() {
  return useSyncExternalStore(
    subscribe,
    () => loaded?.MATERIAL_FILE_ICON_SPRITE,
  );
}

/**
 * Material's icon for a file of this name, by its longest extension Material
 * knows (`tar.gz` before `gz`), with whether it takes the place of an icon
 * Studio's own set has. Undefined until the icons have loaded.
 */
export function materialFileIcon(fileName: string) {
  if (!loaded) return undefined;
  const parts = fileName.toLowerCase().split(".");
  for (let index = 1; index < parts.length; index += 1) {
    const extension = parts.slice(index).join(".");
    const name = loaded.MATERIAL_FILE_ICON_BY_EXTENSION[extension];
    if (name) {
      return {
        name: `material-file-icon-${name}`,
        preferred: PREFERRED_EXTENSIONS.has(extension),
      };
    }
  }
  return undefined;
}

/** The variables that show each icon's light or dark drawing, where Material has both. */
export const MATERIAL_FILE_ICON_THEME_CSS = `
:root { --material-file-icon-light: inline; --material-file-icon-dark: none; }
.dark { --material-file-icon-light: none; --material-file-icon-dark: inline; }
`;
