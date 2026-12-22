/**
 * How long the Dock icon waits to go once nothing needs it, so a window that
 * closes as another opens does not flash it. Short, since its going brings
 * another app forward, which closes a menu opened from the menu bar icon in
 * the meantime.
 */
const HIDE_DELAY_MS = 250;

/** How long until it is asked again: Electron ignores a hide within a second of showing it. */
const HIDE_RETRY_MS = 1100;

/**
 * Shows the Mac's Dock icon while `isNeeded` and takes it away otherwise,
 * except while the menu bar icon's menu is open, which its going would close.
 */
export function createDockIcon({
  dock,
  isNeeded,
}: {
  dock: { hide: () => void; isVisible: () => boolean; show: () => unknown };
  isNeeded: () => boolean;
}) {
  let hiding: NodeJS.Timeout | undefined;
  let isMenuOpen = false;

  const hide = () => {
    hiding = undefined;
    if (isMenuOpen || isNeeded() || !dock.isVisible()) {
      return;
    }
    dock.hide();
    if (dock.isVisible()) {
      hiding = setTimeout(hide, HIDE_RETRY_MS);
    }
  };

  const show = () => {
    clearTimeout(hiding);
    hiding = undefined;
    if (!dock.isVisible()) {
      void dock.show();
    }
  };

  /** Brings the icon in line with whether it is needed. */
  const sync = () => {
    if (isNeeded()) {
      show();
    } else {
      hiding ??= setTimeout(hide, HIDE_DELAY_MS);
    }
  };

  return {
    setMenuOpen: (isOpen: boolean) => {
      isMenuOpen = isOpen;
      if (!isOpen) {
        sync();
      }
    },
    show,
    sync,
  };
}
