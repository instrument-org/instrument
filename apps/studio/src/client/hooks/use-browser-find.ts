import { useGuest } from "@/client/hooks/use-browser-targets";
import { useFindTarget } from "@/client/hooks/use-find-target";
import { getGuest } from "@/client/lib/browser-pool";
import { pageHoldingKeyboard } from "@/client/lib/page-keyboard";
import { registerForegroundBrowser } from "@/client/lib/foreground-browser-registry";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

/** The last search run in any browser panel, which an empty find card opens with. */
let lastFindQuery = "";

/** The find card of each page's panel on screen, by its guest. */
const pageFindOpeners = new Map<BrowserTargetId, () => void>();

/** How long a find card asked for under an overlay waits for the overlay to go. */
const FIND_WAIT_MS = 1000;

/** The page whose find card was asked for while its panel had no opener, and when. */
let awaited: undefined | { at: number; targetId: BrowserTargetId };

/**
 * Opens the find card of the panel showing this page; false when none is on
 * screen. A panel under a full-window overlay has no opener, so one asked for
 * from the command menu opens as the menu goes and the panel lists its own
 * again.
 */
export function openPageFind(targetId: BrowserTargetId): boolean {
  const open = pageFindOpeners.get(targetId);
  if (open === undefined) {
    awaited = { at: Date.now(), targetId };
    return false;
  }
  open();
  return true;
}

/**
 * Find-in-page state and wiring for a browser panel's guest. Owns the find card's
 * open/query/result state, mirrors the guest's `found-in-page` matches, registers
 * as the Cmd+F and Cmd+G target while foreground, and focuses the input on open. Resets
 * when the guest is reaped (`active` -> false) so a later reopen starts clean.
 */
export function useBrowserFind({
  active,
  covered = false,
  isVisible,
  surfaceRef,
  targetId,
}: {
  active: boolean;
  // This host is behind a full-window overlay, so it is not the one Cmd+F
  // should reach. The opener is a single slot: without this, a covered host
  // keeps claiming it, and an overlay that takes the slot and clears
  // it on unmount leaves the panel -- whose own inputs never changed -- never
  // re-registering, so Cmd+F stops working entirely.
  covered?: boolean;
  isVisible: boolean;
  /** The panel, which Cmd+F means while the keyboard is in it. */
  surfaceRef: RefObject<Element | null>;
  targetId: BrowserTargetId;
}) {
  const findInputRef = useRef<HTMLInputElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  // Active match / total from the guest's `found-in-page` event; null before any
  // search runs (or after it's cleared).
  const [findResult, setFindResult] = useState<null | {
    active: number;
    matches: number;
  }>(null);

  // Mirror the guest's match count into the find card. Runs whenever the guest
  // is there; it fires this for every find and clears its highlights on
  // navigation, so a stale count self-corrects on the next search.
  const guest = useGuest(active ? targetId : null);
  useEffect(
    () =>
      guest?.on("found-in-page", ({ result }) => {
        // A count of none before the final update is a count still being
        // taken, which the card would read out as no matches.
        if (result.matches === 0 && !result.finalUpdate) {
          return;
        }
        setFindResult({
          active: result.activeMatchOrdinal,
          matches: result.matches,
        });
      }),
    [guest],
  );

  // Close the card when the page goes to a new address, as a browser does. A
  // reload commits the same address and keeps the card, searching again once
  // the page has loaded, since the reload took the highlights with it; an
  // in-page (hash) navigation fires `did-navigate-in-page` instead, so it
  // keeps it too.
  const openQuery = useRef("");
  useEffect(() => {
    openQuery.current = findOpen ? findQuery : "";
  }, [findOpen, findQuery]);
  useEffect(() => {
    if (!guest) {
      return;
    }
    let committedUrl = guest.url();
    let searchOnLoad = false;
    const offNavigate = guest.on("did-navigate", ({ url }) => {
      setFindResult(null);
      if (url === committedUrl) {
        searchOnLoad = true;
        return;
      }
      committedUrl = url;
      searchOnLoad = false;
      setFindOpen(false);
      setFindQuery("");
    });
    const offLoaded = guest.on("did-stop-loading", () => {
      if (searchOnLoad && openQuery.current) {
        guest.find(openQuery.current);
      }
      searchOnLoad = false;
    });
    return () => {
      offNavigate();
      offLoaded();
    };
  }, [guest]);

  // The guest outlives this panel (it's pooled, not reaped on panel close), so a
  // find left highlighted stays highlighted when the panel remounts with the card
  // closed. Clear the guest's highlight on unmount so a reopen starts clean.
  useEffect(() => {
    return () => {
      getGuest(targetId)?.stopFind("clearSelection");
    };
  }, [targetId]);

  // Register this panel as the foreground browser, so Cmd+R reloads its guest,
  // and as a find target, so Cmd+F opens (and re-focuses) its find card when the
  // keyboard is in the panel or its page, or was last; see
  // foreground-browser-registry for why neither chord can be a renderer keydown.
  const isForeground = active && isVisible && !covered;
  useEffect(() => {
    if (!isForeground) {
      return;
    }
    return registerForegroundBrowser({ targetId });
  }, [isForeground, targetId]);
  useFindTarget({
    anchor: surfaceRef,
    enabled: isForeground,
    findAgain: (forward) => {
      if (findQuery) {
        setFindOpen(true);
        runFind(findQuery, { forward });
      } else {
        openFind();
      }
    },
    // The card is portalled out of the panel, so a press with the caret
    // already in its field is this panel's too.
    holdsKeyboard: () =>
      pageHoldingKeyboard() === targetId ||
      document.activeElement === findInputRef.current,
    openFind,
  });

  // Focus the find input when the card opens (its first render, when the opener
  // above couldn't focus it yet). Deferred a frame so it wins over Radix
  // returning focus to the overflow trigger when opened from the menu.
  useEffect(() => {
    if (!findOpen) {
      return;
    }
    const raf = requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [findOpen]);

  // The guest can be reaped (active -> false) while the card is open; drop its
  // state during render (the pattern React allows over a cascading effect) so a
  // later reopen starts clean rather than showing a stale query and count.
  const [prevActive, setPrevActive] = useState(active);
  if (prevActive !== active) {
    setPrevActive(active);
    if (!active && findOpen) {
      setFindOpen(false);
      setFindQuery("");
      setFindResult(null);
    }
  }

  // Empty query clears the highlight; otherwise search. `forward` is only passed
  // for next/prev stepping (Enter / the arrows); a fresh keystroke omits it so
  // the guest re-anchors from the top.
  function runFind(query: string, options?: { forward: boolean }) {
    const target = getGuest(targetId);
    if (!target) {
      return;
    }
    if (!query) {
      target.stopFind("clearSelection");
      setFindResult(null);
      return;
    }
    lastFindQuery = query;
    target.find(
      query,
      options ? { findNext: true, forward: options.forward } : undefined,
    );
  }

  // Opening an empty card fills in the last search from any page, selected so
  // typing replaces it, and runs it, as a browser does.
  function openFind() {
    setFindOpen(true);
    if (!findQuery && lastFindQuery) {
      setFindQuery(lastFindQuery);
      runFind(lastFindQuery);
    }
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }

  // The latest opener, for a menu outside the panel to call, registered
  // while this panel is the one on screen.
  const openFromMenu = useEffectEvent(() => {
    openFind();
  });
  useEffect(() => {
    if (!isForeground) {
      return;
    }
    const open = () => {
      openFromMenu();
    };
    pageFindOpeners.set(targetId, open);
    if (awaited?.targetId === targetId) {
      const { at } = awaited;
      awaited = undefined;
      if (Date.now() - at < FIND_WAIT_MS) {
        open();
      }
    }
    return () => {
      if (pageFindOpeners.get(targetId) === open) {
        pageFindOpeners.delete(targetId);
      }
    };
  }, [isForeground, targetId]);

  // Closing leaves the match the find was on selected, as a browser does, so
  // the person can copy it or carry on from it.
  const closeFind = () => {
    getGuest(targetId)?.stopFind("keepSelection");
    setFindOpen(false);
    setFindQuery("");
    setFindResult(null);
  };

  return {
    closeFind,
    findInputRef,
    findOpen,
    findQuery,
    findResult,
    openFind,
    runFind,
    setFindQuery,
  };
}
