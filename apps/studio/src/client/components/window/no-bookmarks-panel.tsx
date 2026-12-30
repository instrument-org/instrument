import {
  bookmarksLoadedAtom,
  bookmarksStateAtom,
} from "@/client/bookmarks/store";
import { useCloudWaitTitle } from "@/client/hooks/use-cloud-wait";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { StarIcon } from "@phosphor-icons/react/Star";
import { useAtomValue } from "jotai";
import { type ReactNode } from "react";

/**
 * Whether the web's start shows `NoBookmarksPanel`: once main has read the
 * bookmarks and there are none, on the bar or in a folder.
 */
export function useShowsNoBookmarksPanel(): boolean {
  const isLoaded = useAtomValue(bookmarksLoadedAtom);
  const { bookmarks } = useAtomValue(bookmarksStateAtom);
  return isLoaded && bookmarks.length === 0;
}

/**
 * Where the bookmarks will be, before there are any: a quiet panel the
 * width of the column, and in it a bookmark drawn the way the bar draws
 * one, a plate with the brand's ribbon on it and two more tucked behind,
 * over the way a page gets onto the bar, in the mark of the star at the
 * address field's end that does it. While another computer's may still be
 * arriving, it says what they wait for instead.
 */
export function NoBookmarksPanel() {
  const cloudWait = useCloudWaitTitle();
  if (cloudWait !== undefined) {
    return (
      <BookmarkPlates>
        <p className="text-sm font-medium text-foreground/80">{cloudWait}</p>
        <p className="mt-1.5 text-center text-[13px] leading-6 text-muted-foreground">
          Your bookmarks show up here when they’re ready.
        </p>
      </BookmarkPlates>
    );
  }
  return (
    <BookmarkPlates>
      {/* copy: neil */}
      <p className="text-sm font-medium text-foreground/80">No bookmarks yet</p>
      {/* Words with the key set in their line, so a narrow column wraps
          them as a sentence rather than as three pieces. */}
      <p className="mt-1.5 text-center text-[13px] leading-6 text-balance text-muted-foreground">
        Press
        <span className="mx-1 inline-grid size-5 place-items-center rounded-md bg-card align-middle shadow-xs ring-1 ring-border">
          <StarIcon
            aria-label="the star"
            className="size-3.5 text-foreground/70"
          />
        </span>
        at the end of an address to bookmark a website
      </p>
    </BookmarkPlates>
  );
}

/** The panel with its three plates, over the words it is given. */
function BookmarkPlates({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-black/2 px-6 pt-10 pb-11 dark:bg-white/3">
      {/* One edge color for all three plates, the border's at 70% mixed
          into the plate's fill: opaque, so an edge shows no darker where it
          crosses another. */}
      <div
        aria-hidden
        className="relative mb-5 grid size-16 place-items-center [--plate-edge:color-mix(in_oklab,var(--border)_70%,var(--card))] dark:[--plate-edge:color-mix(in_oklab,white_7%,var(--card))]"
      >
        {/* The two behind: a size down, fanned out from under the front
            one so only their outer corners show. They arrive tucked in a
            little closer and open out once, slowly, as the page appears. */}
        <span className="absolute size-13 -translate-x-4.5 -rotate-12 rounded-xl bg-card/80 shadow-xs ring-1 ring-[color:var(--plate-edge)] transition-[translate,rotate] delay-100 duration-700 ease-out motion-reduce:transition-none starting:-translate-x-2 starting:-rotate-4" />
        <span className="absolute size-13 translate-x-4.5 rotate-12 rounded-xl bg-card/80 shadow-xs ring-1 ring-[color:var(--plate-edge)] transition-[translate,rotate] delay-100 duration-700 ease-out motion-reduce:transition-none starting:translate-x-2 starting:rotate-4" />
        <span className="relative grid size-16 place-items-center overflow-hidden rounded-2xl bg-card shadow-md ring-1 ring-[color:var(--plate-edge)]">
          <GlobeIcon className="size-7 text-muted-foreground/45" />
          {/* A ribbon hung from the plate's top edge, drawn rather than
              taken from the icon set, whose bookmark stands a little below
              the top of its box. */}
          <svg
            className="absolute top-0 right-3 h-4.5 w-3.5 fill-brand-400"
            viewBox="0 0 14 18"
          >
            <path d="M0 0h14v18l-7-4.5L0 18z" />
          </svg>
        </span>
      </div>
      {children}
    </div>
  );
}
