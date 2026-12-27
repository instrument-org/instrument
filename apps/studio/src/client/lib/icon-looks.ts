import { rpcClient } from "@/client/rpc/client";
import {
  DIRECTORY_ICON_HOST,
  MAC_APP_ICON_HOST,
  OWN_APP_ICON_HOST,
} from "@instrument-org/shared/app-icon";
import { type IconLook, iconLookKey } from "@/shared/icon-look";
import { useEffect, useSyncExternalStore } from "react";

/**
 * How each app icon sits on its plate (`IconLook`), as the main process
 * measured it: every look it knows arrives once, before the first icon is
 * drawn in most launches, and an icon it has not measured is asked for when
 * one is first drawn, each commit's together. The window reads no icon's
 * pixels itself. A look's digest is also how a row of site icons tells which
 * sites have the same icon (`same-icon-sites.ts`).
 */

const looks = new Map<string, IconLook>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
let waiting = new Set<string>();
let loaded: Promise<void> | undefined;
/** The most addresses one ask carries, as the route takes them. */
const ASK_SIZE = 500;
/** No look of an icon whose pixels the main process could not read, drawn as it is. */
const AS_IT_IS: IconLook = { ink: null };

/** Calls the listener whenever a look arrives. */
export function subscribeToIconLooks(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function took(found: Record<string, IconLook>) {
  for (const [key, look] of Object.entries(found)) {
    looks.set(key, look);
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Reads every look the main process knows, once per window. */
export function loadIconLooks(): Promise<void> {
  loaded ??= (async () => {
    try {
      const all = await rpcClient.apps.iconLooks.call();
      // A look already measured this launch is newer than the list.
      took(
        Object.fromEntries(
          Object.entries(all).filter(([key]) => !looks.has(key)),
        ),
      );
    } catch {
      // With no list, each icon is drawn as it is (`ask`).
    }
  })();
  return loaded;
}

/** The look of each of `keys`: main's, or drawn as it is where main has none or could not answer. */
async function measured(keys: string[]): Promise<Record<string, IconLook>> {
  try {
    const found = await rpcClient.apps.measureIcons.call({ keys });
    return Object.fromEntries(keys.map((key) => [key, found[key] ?? AS_IT_IS]));
  } catch {
    return Object.fromEntries(keys.map((key) => [key, AS_IT_IS]));
  }
}

/** Asks for the looks of every address waiting, once the commit that drew them has run its effects. */
async function askWaiting() {
  const keys = [...waiting];
  waiting = new Set();
  // The directory's are in the list, which an ask would only repeat.
  await loadIconLooks();
  // Main may have to ask the workspace for an app's own icon, which no other
  // icon waits on.
  const own = keys.filter((key) => isOn(OWN_APP_ICON_HOST, key));
  const others = keys.filter((key) => !isOn(OWN_APP_ICON_HOST, key));
  await Promise.all([askInBatches(others), askInBatches(own)]);
}

async function askInBatches(keys: string[]) {
  for (let start = 0; start < keys.length; start += ASK_SIZE) {
    const batch = keys.slice(start, start + ASK_SIZE);
    took(await measured(batch));
  }
}

/** The look of the icon at `src` as known now, without asking for it (`askIconLook`). */
export function iconLookNow(src: string): IconLook | undefined {
  return looks.get(iconLookKey(src));
}

/** Asks the main process for the look of the icon at `src`, once a session. */
export function askIconLook(src: string) {
  ask(iconLookKey(src));
}

function ask(key: string) {
  if (asked.has(key)) {
    return;
  }
  asked.add(key);
  // A shipped icon's look comes with the list. A site's icon and a Mac
  // app's are asked for even when their looks are known, since the site or
  // an update of the app may have given it another.
  if (
    isOn(DIRECTORY_ICON_HOST, key) ||
    (looks.has(key) && !isOn("site-icon", key) && !isOn(MAC_APP_ICON_HOST, key))
  ) {
    void loadIconLooks().then(() => {
      if (!looks.has(key)) {
        took({ [key]: AS_IT_IS });
      }
    });
    return;
  }
  // Every icon a commit draws asks from its own effect, all in one task, so
  // a microtask after them sends them as one ask.
  if (waiting.size === 0) {
    queueMicrotask(() => void askWaiting());
  }
  waiting.add(key);
}

/** Whether `key` is an address on `host`, not one that only names such an address (`or`). */
function isOn(host: string, key: string) {
  return key.includes(`://${host}/`);
}

/**
 * The look of the icon at `src`: undefined until the main process has
 * answered for it, and `ink: null` where it could not read it.
 */
export function useIconLook(src: string | undefined): IconLook | undefined {
  const key = src === undefined ? undefined : iconLookKey(src);
  const look = useSyncExternalStore(subscribeToIconLooks, () =>
    key === undefined ? undefined : looks.get(key),
  );
  useEffect(() => {
    if (key !== undefined) {
      ask(key);
    }
  }, [key]);
  return look;
}
