/**
 * How long after the menu starts to close its replacement waits: the row the
 * person chose is told only once it has closed, and one already replaced
 * never hears of it.
 */
const SETTLE_MS = 500;

/** The part of Electron's `Menu` this reads. */
interface OpeningMenu {
  on(event: "menu-will-close", listener: () => void): unknown;
  on(event: "menu-will-show", listener: () => void): unknown;
}

/**
 * Keeps an icon's menu set ahead of the click that opens it, replaced only
 * when what it shows would change. With `waitsWhileOpen`, never while the
 * person has it open or has just chosen from it.
 */
export function createMenuAhead<M extends OpeningMenu>({
  onOpenChange,
  read,
  set,
  waitsWhileOpen,
}: {
  onOpenChange: (isOpen: boolean) => void;
  /** The menu as it would be now: what it shows, and how to build it. */
  read: () => { build: () => M; shows: string };
  set: (menu: M) => void;
  /** Off where the system does not say reliably when a menu opens and closes. */
  waitsWhileOpen: boolean;
}) {
  let shown: string | undefined;
  let isBusy = false;
  let settling: NodeJS.Timeout | undefined;

  const refresh = () => {
    if (isBusy) {
      return;
    }
    const { build, shows } = read();
    if (shows === shown) {
      return;
    }
    shown = shows;
    const menu = build();
    if (waitsWhileOpen) {
      menu.on("menu-will-show", () => {
        clearTimeout(settling);
        isBusy = true;
        onOpenChange(true);
      });
      menu.on("menu-will-close", () => {
        onOpenChange(false);
        clearTimeout(settling);
        settling = setTimeout(() => {
          isBusy = false;
          refresh();
        }, SETTLE_MS);
      });
    }
    set(menu);
  };

  return {
    refresh,
    /** Forgets the menu it set, for an icon taken away or made again. */
    reset: () => {
      clearTimeout(settling);
      isBusy = false;
      shown = undefined;
    },
  };
}
