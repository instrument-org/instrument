import { type GuestHandle } from "@/client/lib/browser-pool";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { atom, useAtomValue, useStore } from "jotai";

type TypedLoad = { guest: GuestHandle; url: string };

/** Each page's load on its way to an address a person gave it in its field. */
const typedLoadsAtom = atom<ReadonlyMap<BrowserTargetId, TypedLoad>>(new Map());

/**
 * The address a person sent a page to from its address field, for as long as
 * that load is on its way and the page is still at the one before, and what
 * sends it there.
 *
 * The field says this address over a page that isn't at it, so nothing but
 * `load` sets it: a page's own navigation, an agent's, a link's and a step
 * through its history never do, and one that starts meanwhile ends it. So does
 * the load landing anywhere, failing, being stopped, or coming to nothing, as
 * one that is a download or that the page's own dialog refuses does.
 */
export function useTypedLoad(targetId: BrowserTargetId | undefined): {
  load: (guest: GuestHandle, url: string) => void;
  url: string | undefined;
} {
  const store = useStore();
  const guest = useGuest(targetId);
  const typed = useAtomValue(typedLoadsAtom);
  const mine = targetId === undefined ? undefined : typed.get(targetId);
  return {
    load: (into, url) => {
      startTypedLoad(into, url, (change) => {
        store.set(typedLoadsAtom, change);
      });
    },
    // One asked of a guest since let go says nothing of the guest in its place.
    url: mine !== undefined && mine.guest === guest ? mine.url : undefined,
  };
}

function startTypedLoad(
  guest: GuestHandle,
  asked: string,
  update: (
    change: (
      loads: ReadonlyMap<BrowserTargetId, TypedLoad>,
    ) => ReadonlyMap<BrowserTargetId, TypedLoad>,
  ) => void,
) {
  // Spelled as the page will spell it, so the field doesn't change as it lands.
  const url = spelled(asked);
  const load: TypedLoad = { guest, url };
  let hasStarted = false;
  const end = () => {
    for (const stop of stops) {
      stop();
    }
    update((loads) => {
      if (loads.get(guest.targetId) !== load) {
        return loads;
      }
      const rest = new Map(loads);
      rest.delete(guest.targetId);
      return rest;
    });
  };
  const stops = [
    guest.on("did-start-navigation", (event) => {
      if (!event.isMainFrame || event.isInPlace) {
        return;
      }
      if (spelled(event.url) === url) {
        hasStarted = true;
      } else {
        end();
      }
    }),
    guest.on("did-navigate", end),
    guest.on("did-navigate-in-page", (event) => {
      // The address was a place in the page up.
      if (event.isMainFrame && spelled(event.url) === url) {
        end();
      }
    }),
    // Until this load starts, what fails and stops is the one it called off.
    guest.on("did-fail-load", ({ isMainFrame, validatedURL }) => {
      if (isMainFrame && (hasStarted || spelled(validatedURL) === url)) {
        end();
      }
    }),
    guest.on("did-stop-loading", () => {
      if (hasStarted) {
        end();
      }
    }),
  ];
  update((loads) => new Map(loads).set(guest.targetId, load));
  // A load that never started has no event to say so. One that did can settle
  // here ahead of the event that says where the page is, which ends it.
  guest.load(asked).catch(() => {
    if (!hasStarted) {
      end();
    }
  });
}

function spelled(url: string) {
  return URL.parse(url)?.href ?? url;
}
