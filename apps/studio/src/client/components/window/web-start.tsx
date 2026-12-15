import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { APPS_HREF } from "@/client/atoms/window";
import { useOpenAddress } from "@/client/bookmarks/open-address";
import { openClearBrowsingData } from "@/client/atoms/clear-browsing-data-modal";
import { bookmarksStateAtom } from "@/client/bookmarks/store";
import { LargePageFavicon } from "@/client/components/favicon";
import {
  noteTypedPage,
  useBrowserStartPages,
} from "@/client/hooks/use-browser-history";
import { rpcClient } from "@/client/rpc/client";
import { BroomIcon } from "@phosphor-icons/react/Broom";
import { useAtomValue } from "jotai";
import { type ReactNode } from "react";
import { toast } from "@/client/lib/toast";

import { AppIcon } from "./app-icon";
import { hostOf } from "./bookmark-edits";
import { bookmarkClicks, type OpenAddress } from "./bookmark-menu";
import { useWindow } from "./context";
import { contentOfAddress, useContentDrag } from "./drag/content-drag";
import { useGroupTab } from "./group-tab";
import { askedFromTab, askedOfBookmark } from "./open-ask";
import { PageContextMenu, usePageClicks } from "./page-menu";
import { PageSection } from "./page-section";
import { AppMenu, appClicks, type OwnApp } from "./side-panel";
import { useOwnApps } from "./use-own-apps";
import { VisitedPageRows } from "./visited-page-rows";

/**
 * The web's starting view, laid out as a browser's new tab under the
 * bookmarks bar, which stands over it whether or not the bar is shown
 * elsewhere: the person's own apps on a line, A to Z as the side panel lists
 * them, then the sites visited most as cards, then the pages lately seen as
 * a list, both from the history History's Websites read. A bookmarked site
 * is on the bar and an app's site is on the line, so both are left out of
 * the cards. The tab's own address
 * row, empty and holding the caret, is where an address goes, and anywhere
 * it goes arrives as a tab. Every card and row drags out as its link, to a
 * tab group or anywhere a link goes, and a middle click or a Cmd-click
 * opens it in a tab of its own, waiting behind.
 */
export function WebStart({
  onOpenPage,
  onVisit,
}: {
  onOpenPage: (url: string) => void;
  /** A screen of the app's own in this tab: an app's page, or the Apps page. */
  onVisit: (href: string) => void;
}) {
  const bookmarks = useAtomValue(bookmarksStateAtom).bookmarks;
  const apps = useOwnApps().toSorted((a, b) => a.name.localeCompare(b.name));
  const { recent, frequent } = useBrowserStartPages(
    bookmarks.map((bookmark) => bookmark.url),
    apps.flatMap((app) => app.opensAt ?? []),
  );
  const clicksFor = usePageClicks();
  // Off the row only: the site's pages stay in history and in Recent pages.
  const setFrequentHidden = (url: string, isHidden: boolean) =>
    rpcClient.history.setFrequentHidden.call({ isHidden, url });
  const hideFrequent = (url: string) => {
    setFrequentHidden(url, true)
      .then(() => {
        toast("Removed from Frequently visited", {
          action: {
            label: UNDO_LABEL,
            onClick: () => {
              void setFrequentHidden(url, false).catch((error: unknown) => {
                toast.error("Couldn’t put the site back", { cause: error });
              });
            },
          },
          description: hostOf(url),
        });
      })
      .catch((error: unknown) => {
        toast.error("Couldn’t remove the site", { cause: error });
      });
  };
  // A shortcut is an address the person chose, so opening one counts the
  // way typing it would.
  const openShortcut = (url: string) => {
    noteTypedPage(url);
    onOpenPage(url);
  };
  return (
    <div className="h-full min-h-0 overflow-y-auto scroll-fade-y">
      {/* The Apps place's column, so moving between the two places never
          moves the edges the page is read against. */}
      <div className="mx-auto w-full max-w-5xl space-y-10 px-10 pt-20 pb-14">
        {apps.length > 0 && (
          <AppsLine apps={apps} onOpenPage={onOpenPage} onVisit={onVisit} />
        )}
        {frequent.length === 0 && recent.length === 0 && (
          <div className="flex flex-col items-center gap-1 pt-10 text-center">
            <p className="text-sm font-medium">No websites yet</p>
            <p className="text-[13px] text-muted-foreground">
              Websites you visit show up here.
            </p>
          </div>
        )}
        {frequent.length > 0 && (
          <PageSection title="Frequently visited">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-3">
              {frequent.map((page) => (
                <PageContextMenu
                  key={page.url}
                  onOpen={openShortcut}
                  onRemove={() => {
                    hideFrequent(page.url);
                  }}
                  removeLabel="Remove from Frequently visited"
                  url={page.url}
                >
                  <LinkDrag title={page.title} url={page.url}>
                    {(dragProps) => (
                      <button
                        className="group flex min-w-0 flex-col items-start gap-3 rounded-xl border border-border bg-card p-4 text-left hover:bg-accent/50 data-[state=open]:bg-accent/50"
                        {...clicksFor(page.url, openShortcut)}
                        {...dragProps}
                        title={`${page.title || hostOf(page.url)}\n${page.url}`}
                        type="button"
                      >
                        <LargePageFavicon
                          className="size-7"
                          favicon={page.favicon}
                          size={28}
                          url={page.url}
                        />
                        <span className="w-full min-w-0">
                          <span className="block truncate text-[13px] font-medium">
                            {hostOf(page.url)}
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {page.title || hostOf(page.url)}
                          </span>
                        </span>
                      </button>
                    )}
                  </LinkDrag>
                </PageContextMenu>
              ))}
            </div>
          </PageSection>
        )}
        {recent.length > 0 && (
          <PageSection
            action={{
              icon: <BroomIcon className="size-3.5" />,
              label: "Clear Browsing Data",
              onPress: openClearBrowsingData,
            }}
            title="Recent pages"
          >
            <VisitedPageRows
              hasHost
              isCompact
              onOpen={onOpenPage}
              visits={recent.map((page) => ({ page }))}
            />
          </PageSection>
        )}
      </div>
    </div>
  );
}

/**
 * The person's own apps, each its icon over its name as on the Apps page's
 * line, wrapping onto as many lines as they take. A press goes to the app's
 * site where it has one, else its page in Instrument, as in the side panel,
 * whose menu it has too; the heading opens the Apps page.
 */
function AppsLine({
  apps,
  onOpenPage,
  onVisit,
}: {
  apps: OwnApp[];
  onOpenPage: (url: string) => void;
  onVisit: (href: string) => void;
}) {
  const appWindow = useWindow();
  const tab = useGroupTab()?.id;
  const openAddress = useOpenAddress({
    loadHere: onOpenPage,
    visitHere: onVisit,
  });
  // An app's site is an address the person chose, so opening it counts the
  // way typing it would.
  const open: OpenAddress = (address, asked) => {
    noteTypedPage(address);
    openAddress(address, asked);
  };
  const openScreen: OpenAddress = (href, asked) => {
    if (asked === undefined) {
      onVisit(href);
    } else {
      appWindow.openScreen(
        href,
        askedOfBookmark(tab === undefined ? asked : askedFromTab(asked, tab)),
      );
    }
  };
  return (
    <PageSection opens={bookmarkClicks(APPS_HREF, openScreen)} title="Apps">
      {/* Out by a cell's padding, so the first icon lines up with the
          heading and the cards under it. */}
      <div className="-mt-1 -ml-3 flex flex-wrap gap-1">
        {apps.map((app) => (
          <AppMenu app={app} key={app.slug} open={open} openScreen={openScreen}>
            <button
              className="flex w-16.5 shrink-0 cursor-default flex-col items-center gap-1.5 rounded-xl py-1.5 hover:bg-foreground/5 data-[state=open]:bg-foreground/5"
              {...appClicks(app, open, openScreen)}
              type="button"
            >
              <AppIcon
                className="size-10"
                icon={app.icon}
                name={app.name}
                plate
                site={app.site}
              />
              <span className="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">
                {app.name}
              </span>
            </button>
          </AppMenu>
        ))}
      </div>
    </PageSection>
  );
}

/** A mark or a card, given the props that drag it out as its page's link (`useContentDrag`). */
function LinkDrag({
  children,
  title,
  url,
}: {
  children: (dragProps: ReturnType<typeof useContentDrag>) => ReactNode;
  title: string;
  url: string;
}) {
  return children(useContentDrag(contentOfAddress(url, title)));
}
