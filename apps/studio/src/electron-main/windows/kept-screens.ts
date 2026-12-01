import { publisher } from "@/electron-main/rpc/publisher";
import { type KeptScreensConfig } from "@instrument-org/workspace/electron";
import { webContents } from "electron";

/**
 * The screens each window keeps drawn out of sight (`kept-screens.ts` in the
 * window), which critical memory puts away in one list with the pages
 * (`toPutAwayForMemory`). Each window says which it keeps and whether each
 * plays; main times how long each has been out of sight on the clock the
 * pages use, which stops while the computer sleeps.
 */

interface KeptScreen {
  /** When main first heard it out of sight, on `performance.now()`. */
  hiddenSince: number;
  playing: boolean;
}

const byWindow = new Map<number, Map<string, KeptScreen>>();

/** What a window keeps out of sight now, replacing what it said before. */
export function noteKeptScreens(
  webContentsId: number,
  screens: readonly { id: string; playing: boolean }[],
) {
  const before = byWindow.get(webContentsId);
  if (before === undefined) {
    webContents.fromId(webContentsId)?.once("destroyed", () => {
      byWindow.delete(webContentsId);
    });
  }
  const now = performance.now();
  byWindow.set(
    webContentsId,
    new Map(
      screens.map(({ id, playing }) => [
        id,
        { hiddenSince: before?.get(id)?.hiddenSince ?? now, playing },
      ]),
    ),
  );
}

/** The screens out of sight in every window, one entry per tab: seen last where it was seen latest, playing where any plays. */
function outOfSight(): ReturnType<KeptScreensConfig["outOfSight"]> {
  const now = performance.now();
  const byId = new Map<string, { hiddenForMs: number; playing: boolean }>();
  for (const screens of byWindow.values()) {
    for (const [id, { hiddenSince, playing }] of screens) {
      const before = byId.get(id);
      const hiddenForMs = now - hiddenSince;
      byId.set(id, {
        hiddenForMs: Math.min(hiddenForMs, before?.hiddenForMs ?? hiddenForMs),
        playing: playing || before?.playing === true,
      });
    }
  }
  return [...byId].map(([id, facts]) => ({ facts, id }));
}

/** Asks every window keeping the screen to let it go. */
function putAway(id: string) {
  for (const [webContentsId, screens] of byWindow) {
    if (screens.delete(id)) {
      publisher.publish("window.put-away-screen", { id, webContentsId });
    }
  }
}

export const keptScreens: KeptScreensConfig = { outOfSight, putAway };
