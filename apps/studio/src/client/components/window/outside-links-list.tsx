import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { PageFavicon } from "@/client/components/favicon";
import {
  LargePicturesIcon,
  OneLineIcon,
  SmallPicturesIcon,
} from "@/client/components/icons/row-density-icons";
import { useTheme } from "@/client/components/theme-provider";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useIsLongWait } from "@/client/components/ui/delayed";
import { featuresAtom } from "@/client/atoms/features";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { useKeptVersion } from "@/client/lib/opened-picture";
import { toast } from "@/client/lib/toast";
import { useSeenSrc } from "@/client/lib/use-seen-src";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  addressKey,
  addressOfTab,
  hrefOfPath,
  targetOfAddress,
} from "@/shared/bookmark-address";
import { fileHref } from "@/shared/computer-href";
import {
  type OutsideLinkItem,
  OUTSIDE_LINKS_LABELS,
} from "@/shared/outside-links-list";
import { folderOf } from "@/shared/window/host-path";
import { type WindowTab } from "@/shared/window/window-tab";
import { shownName } from "@instrument-org/shared";
import { CalendarBlankIcon } from "@phosphor-icons/react/CalendarBlank";
import { TagIcon } from "@phosphor-icons/react/Tag";
import {
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { type ComponentType, type ReactElement, useState } from "react";

import { AddressMark } from "./app-chip";
import { bookmarkClicks, type OpenAddress } from "./bookmark-menu";
import { hostOf } from "./bookmark-edits";
import { dayHeading, hasWords, shortActivityLabel } from "./chats";
import { pressShortcut } from "./drag/press-bookmark";
import { TITLED_NAME } from "./file-info";
import { readFileTitles, titlesReadForTabs } from "./file-tab-titles";
import { HEAD_ICON_BUTTON, ViewOption } from "./filter-head";
import { FolderMark } from "./folder-mark";
import {
  groupOutsideLinks,
  OUTSIDE_LINK_GROUPINGS,
  OUTSIDE_LINK_LOOKS,
  type OutsideLinkGrouping,
  type OutsideLinkLook,
  outsideLinkGroupingAtom,
  outsideLinkLookAtom,
} from "./outside-link-view";
import { PageContextMenu } from "./page-menu";
import { PANEL_ROW, PanelLines } from "./panel-lines";
import { PlaceMenu } from "./place-menu";
import { NoSearchResults, SearchField } from "./search-field";
import { useSidePanel } from "./side-panel-state";
import { LINK_ROW_ATTRIBUTE, useLinkSteps } from "./use-link-steps";
import { useMinuteClock } from "./use-minute-clock";
import { useWindowTabs } from "./window-tabs";

/** What links from outside opened, newest first; none while the `outside_links` flag is off. */
export function useOutsideLinks(): OutsideLinkItem[] {
  const isOn = useAtomValue(featuresAtom).outside_links === true;
  const { data } = useQuery(
    rpcClient.outsideLinks.live.list.experimental_liveOptions({
      input: isOn ? undefined : skipToken,
    }),
  );
  return isOn ? (data ?? []) : [];
}

/** A link as a row shows it. */
interface ShownLink extends OutsideLinkItem {
  title: string;
}

/**
 * The links with the title each row shows: what a page or a Markdown file
 * calls itself, else the file's name; a web page's title when it was last
 * open here, else its site and path. A file that is not on this computer
 * goes by its name. A title still being read is `""`, so no name is drawn for
 * a moment and then swapped for it, until it has taken long.
 */
export function useShownLinks(links: readonly OutsideLinkItem[]): ShownLink[] {
  const paths = links.flatMap(({ url }) => {
    const target = targetOfAddress(url);
    return target?.kind === "path" && TITLED_NAME.test(target.path)
      ? [target.path]
      : [];
  });
  const queryClient = useQueryClient();
  const titledPaths = paths.slice(0, TITLES_AT_ONCE).toSorted();
  const { data: fileTitles, isError } = useQuery({
    enabled: titledPaths.length > 0,
    // A link just opened is in a tab too, which may have read its title.
    placeholderData: (previous) => ({
      ...titlesReadForTabs(queryClient, titledPaths),
      ...previous,
    }),
    queryFn: () => readFileTitles(titledPaths),
    queryKey: ["outside-link-titles", titledPaths],
    retry: false,
    // A page's title is rewritten outside the app.
    staleTime: 0,
  });
  const pages = links.flatMap(({ url }) =>
    targetOfAddress(url)?.kind === "page" ? [url] : [],
  );
  const pageTitles = useQueries({
    combine: (results) =>
      new Map(
        pages.map((url, index) => {
          const result = results[index];
          return [url, result?.isPending ? undefined : (result?.data ?? null)];
        }),
      ),
    queries: pages.map((url) =>
      rpcClient.history.live.title.experimental_liveOptions({
        input: { url },
      }),
    ),
  });
  // What each link calls itself: `null` for one with no title, `undefined`
  // for one not read yet.
  const ownTitles = links.map(({ url }) => {
    const target = targetOfAddress(url);
    if (target?.kind !== "path") return pageTitles.get(url);
    return TITLED_NAME.test(target.path) && !isError
      ? fileTitles?.[target.path]
      : null;
  });
  const isLongWait = useIsLongWait(ownTitles.includes(undefined));
  return links.map((link, index) => {
    const own = ownTitles[index];
    const target = targetOfAddress(link.url);
    return {
      ...link,
      title:
        own === undefined && !isLongWait
          ? ""
          : (own ??
            (target?.kind === "path"
              ? shownName(target.path)
              : link.url
                  .replace(/^https?:\/\/(?:www\.)?/i, "")
                  .replace(/\/$/, ""))),
    };
  });
}

/** The most files main reads the titles of in one ask. */
const TITLES_AT_ONCE = 5000;

/** A page's file, which one marked as downloaded never runs from a link (`fileHref`). */
const PAGE_FILE = /\.html?$/i;

/** The address a row opens, drags and is asked by: a screen's for a file or folder, and a web page's own. */
function hrefOfLink({ hosted, url }: OutsideLinkItem): string {
  const target = targetOfAddress(url);
  if (target?.kind !== "path") {
    return url;
  }
  return !target.isFolder && PAGE_FILE.test(target.path) && hosted !== true
    ? fileHref(target.path, { fromLink: true })
    : hrefOfPath(target);
}

/** What a tab shows, as the list keys an address; none for a tab with no address. */
function shownKeyOf(tab: WindowTab | undefined): string | undefined {
  const address = tab && addressOfTab(tab);
  return address === undefined ? undefined : addressKey(address);
}

/**
 * Rows for links, in one of the list's looks. Each opens, drags and is asked
 * by as a bookmark of what it names (`bookmarkClicks`), but that one a tab of
 * the group shows comes up there, and its menu also takes it off the list,
 * which leaves the file as it is. `listProps` go on what holds the rows, for
 * the arrows to step through them (`useLinkSteps`).
 */
export function useOutsideLinkRows({
  group,
  links,
  now,
  open,
  openScreen,
}: {
  group: string;
  /** The links in the order the rows are in. */
  links: readonly ShownLink[];
  now: Date;
  /** Opens a web page. */
  open: OpenAddress;
  /** Opens a file or folder by its screen. */
  openScreen: OpenAddress;
}) {
  const windowTabs = useWindowTabs();
  const layout = windowTabs.layoutOf(group);
  const side = layout.sides[layout.focused];
  const shownKey = shownKeyOf(side?.tabs.find((tab) => tab.id === side.up));
  const openHere = (link: ShownLink) => {
    const key = addressKey(link.url);
    const showing =
      key === shownKey
        ? undefined
        : layout.sides
            .flatMap(({ tabs }) => tabs)
            .find((tab) => shownKeyOf(tab) === key);
    if (showing === undefined) {
      const opens =
        targetOfAddress(link.url)?.kind === "path" ? openScreen : open;
      opens(hrefOfLink(link));
    } else {
      windowTabs.arriveAt(showing.id);
    }
  };
  const { currentId, listProps, noteClick, pickedId } = useLinkSteps({
    ids: links.map(({ id }) => id),
    onOpen: (id) => {
      const link = links.find((each) => each.id === id);
      if (link) {
        openHere(link);
      }
    },
    shownId: links.find(({ url }) => addressKey(url) === shownKey)?.id,
  });
  const row = (
    link: ShownLink,
    {
      grouping = "date",
      look = "titles",
    }: { grouping?: OutsideLinkGrouping; look?: OutsideLinkLook } = {},
  ) => (
    <OutsideLinkRow
      grouping={grouping}
      isShown={link.id === currentId}
      key={link.id}
      link={link}
      look={look}
      now={now}
      onOpenHere={() => {
        noteClick(link.id);
        openHere(link);
      }}
      open={open}
      openScreen={openScreen}
    />
  );
  return { listProps, pickedId, row };
}

function OutsideLinkRow({
  grouping,
  isShown,
  link,
  look,
  now,
  onOpenHere,
  open,
  openScreen,
}: {
  grouping: OutsideLinkGrouping;
  /** Whether the tab the panel belongs to shows it, or is about to. */
  isShown: boolean;
  link: ShownLink;
  look: OutsideLinkLook;
  now: Date;
  /** Opens it for a plain click. */
  onOpenHere: () => void;
  open: OpenAddress;
  openScreen: OpenAddress;
}) {
  const target = targetOfAddress(link.url);
  const href = hrefOfLink(link);
  const opens = target?.kind === "path" ? openScreen : open;
  const removal = {
    label: OUTSIDE_LINKS_LABELS.remove,
    run: () => {
      rpcClient.outsideLinks.remove
        .call({ id: link.id })
        .catch((error: unknown) => {
          toast.error("Couldn’t remove that", { cause: error });
        });
    },
  };
  const title = (
    <span className="min-w-0 flex-1 truncate">
      {/* A space holds the line's height while the title is being read. */}
      {link.title || "\u00a0"}
    </span>
  );
  const time = (
    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
      {shortActivityLabel(new Date(link.at), now)}
    </span>
  );
  const row = (
    <button
      aria-current={isShown || undefined}
      className={cn(
        PANEL_ROW,
        look === "smallPictures" && "h-auto gap-2.5 py-1.5",
        look === "largePictures" && "h-auto flex-col items-stretch gap-1.5 p-2",
        isShown && "bg-foreground/8 text-foreground",
      )}
      {...{ [LINK_ROW_ATTRIBUTE]: link.id }}
      {...bookmarkClicks(href, (address, asked) => {
        if (asked === undefined) {
          onOpenHere();
        } else {
          opens(address, asked);
        }
      })}
      onPointerDown={(event) => {
        pressShortcut(event, {
          title: link.title,
          ...(target?.kind === "path" ? { href } : { url: href }),
        });
      }}
      type="button"
    >
      {look === "titles" ? (
        <>
          <span className="flex size-4 shrink-0 items-center justify-center">
            <AddressMark address={link.url} className="size-4" />
          </span>
          {title}
          {time}
        </>
      ) : look === "smallPictures" ? (
        <>
          <LinkPicture className="h-11 w-16" link={link} size={512} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              {title}
              {time}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {grouping === "topic"
                ? dayHeading(new Date(link.at), now)
                : (link.topic ?? placeLabel(link.url))}
            </span>
          </span>
        </>
      ) : (
        <>
          <LinkPicture
            className="aspect-[16/10] w-full"
            link={link}
            size={1024}
          />
          <span className="flex w-full items-center gap-2">
            {title}
            {time}
          </span>
        </>
      )}
    </button>
  );
  return target?.kind === "path" ? (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <PlaceMenu
        hostPath={target.path}
        kind={target.isFolder ? "folder" : "file"}
        onOpen={(options) => {
          openScreen(href, options);
        }}
        removal={removal}
      />
    </ContextMenu>
  ) : (
    <PageContextMenu
      onOpen={(url) => {
        open(url);
      }}
      onRemove={removal.run}
      removeLabel={removal.label}
      url={link.url}
    >
      {row}
    </PageContextMenu>
  );
}

/** The menu a heading over links has, `children` being the heading: it empties the list, which the toast can undo. */
export function LinksHeadingMenu({ children }: { children: ReactElement }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={clearLinks}>
          {OUTSIDE_LINKS_LABELS.clear}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function clearLinks() {
  rpcClient.outsideLinks.clear.call().then(
    () => {
      toast("Links cleared", {
        action: {
          label: "Undo",
          onClick: () => {
            rpcClient.outsideLinks.undoClear.call().catch((error: unknown) => {
              toast.error("Couldn’t restore your links", { cause: error });
            });
          },
        },
      });
    },
    (error: unknown) => {
      toast.error("Couldn’t clear your links", { cause: error });
    },
  );
}

/** Where a link with no topic is, in a word or two: a page's site, or the folder a file is in. */
function placeLabel(url: string): string {
  const target = targetOfAddress(url);
  return target?.kind === "path"
    ? shownName(folderOf(target.path))
    : hostOf(url);
}

/**
 * What a link opens, drawn small: the picture the app keeps of a file
 * (`file-thumbnails.ts` in main), asked for once the row has been on screen.
 * A file with no picture, a folder and a web page show their mark in its place.
 */
function LinkPicture({
  className,
  link,
  size,
}: {
  className: string;
  link: ShownLink;
  size: 512 | 1024;
}) {
  const { resolvedTheme } = useTheme();
  // The file's own time is not known, so the address names the minute, as
  // `FilePicture`'s does.
  const [minute] = useState(() => Math.floor(Date.now() / 60_000));
  const [failed, setFailed] = useState<string>();
  const target = targetOfAddress(link.url);
  const hostPath =
    target?.kind === "path" && !target.isFolder ? target.path : undefined;
  const version = useKeptVersion(hostPath ?? "", `minute-${minute}`);
  const picture =
    hostPath === undefined
      ? ""
      : getComputerThumbnailUrl({
          hostPath,
          // Only named here, so macOS is asked for no folder on its account.
          isListed: true,
          size,
          theme: resolvedTheme,
          version,
        });
  const { ref, src } = useSeenSrc(failed === picture ? undefined : picture);
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-foreground/4 ring-1 ring-border",
        className,
      )}
      ref={ref}
    >
      {src ? (
        <img
          alt=""
          className="size-full object-cover object-left-top"
          draggable={false}
          onError={() => {
            setFailed(picture);
          }}
          src={src}
        />
      ) : hostPath !== undefined ? (
        <FileTypeIcon className="size-5" fileName={shownName(hostPath)} />
      ) : target?.kind === "path" ? (
        <FolderMark path={target.path} size="row" />
      ) : (
        <PageFavicon className="size-5" hasTooltip={false} url={link.url} />
      )}
    </span>
  );
}

/** A line of the whole list: a heading, or a link under it. */
type LinkLine =
  | { heading: string; id: string; isFirst: boolean; kind: "heading" }
  | { id: string; kind: "link"; link: ShownLink };

/** A row's height in layout px in each look, until it is measured. */
const ROW_HEIGHT_GUESS = {
  largePictures: 210,
  smallPictures: 56,
  titles: 28,
} satisfies Record<OutsideLinkLook, number>;

/** Every link the list has, narrowed by the search, under the headings and in the look picked. */
export function AllOutsideLinks({
  group,
  open,
  openScreen,
}: {
  group: string;
  open: OpenAddress;
  openScreen: OpenAddress;
}) {
  const now = useMinuteClock();
  const links = useShownLinks(useOutsideLinks());
  const [search, setSearch] = useState("");
  const look = useAtomValue(outsideLinkLookAtom);
  const grouping = useAtomValue(outsideLinkGroupingAtom);
  const sidePanel = useSidePanel(group);
  const found = links.filter((link) => {
    const target = targetOfAddress(link.url);
    return hasWords(search, [
      link.title,
      link.topic ?? "",
      target?.kind === "path" ? shownName(target.path) : link.url,
    ]);
  });
  const lines = groupOutsideLinks(found, grouping, now).flatMap(
    ({ heading, id, links: under }, at): LinkLine[] => [
      { heading, id, isFirst: at === 0, kind: "heading" },
      ...under.map((link) => ({ id: link.id, kind: "link" as const, link })),
    ],
  );
  const { listProps, pickedId, row } = useOutsideLinkRows({
    group,
    links: lines.flatMap((line) => (line.kind === "link" ? [line.link] : [])),
    now,
    open,
    openScreen,
  });
  return (
    <div
      aria-label={OUTSIDE_LINKS_LABELS.all}
      className="flex min-h-0 flex-1 flex-col outline-hidden"
      role="group"
      {...listProps}
    >
      <div className="mb-1 flex shrink-0 items-center gap-1 pl-1 [&_button]:[-webkit-app-region:no-drag]">
        <SearchField
          className="h-8 pl-7 text-[13px] [-webkit-app-region:no-drag] [&>svg]:left-2.5"
          onChange={setSearch}
          // Floating, the panel goes away on the Escape that would only
          // have let go of the field.
          {...(sidePanel.isFloating && {
            onEscapeEmpty: () => {
              sidePanel.setOpen(false);
            },
          })}
          placeholder="Search"
          value={search}
        />
        <LinksViewButton />
      </div>
      {lines.length > 0 ? (
        <PanelLines
          heightOf={(line) =>
            line.kind === "heading" ? 32 : ROW_HEIGHT_GUESS[look]
          }
          idOf={(line) => line.id}
          inViewId={pickedId}
          key={look}
          lines={lines}
        >
          {(line) =>
            line.kind === "heading" ? (
              <LinksHeadingMenu>
                <h3
                  className={cn(
                    "flex h-6 shrink-0 items-center px-2 text-xs font-medium text-muted-foreground",
                    !line.isFirst && "mt-2",
                  )}
                >
                  <span className="truncate">{line.heading}</span>
                </h3>
              </LinksHeadingMenu>
            ) : (
              row(line.link, { grouping, look })
            )
          }
        </PanelLines>
      ) : search.trim() !== "" ? (
        <NoSearchResults
          className="items-start px-2 py-1.5 text-left text-[13px]"
          onClear={() => {
            setSearch("");
          }}
          words={search}
        />
      ) : (
        <p className="px-2 py-1.5 text-[13px] text-muted-foreground">
          Files and pages you open with “Open in Instrument” links will show up
          here
        </p>
      )}
    </div>
  );
}

const LOOKS: Record<
  OutsideLinkLook,
  { icon: ComponentType<{ className?: string }>; label: string }
> = {
  largePictures: { icon: LargePicturesIcon, label: "Large Pictures" },
  smallPictures: { icon: SmallPicturesIcon, label: "Small Pictures" },
  titles: { icon: OneLineIcon, label: "Titles" },
};

const GROUPINGS: Record<
  OutsideLinkGrouping,
  { icon: ComponentType<{ className?: string }>; label: string }
> = {
  date: { icon: CalendarBlankIcon, label: "Date" },
  topic: { icon: TagIcon, label: "Topic" },
};

/**
 * The view button at the search's end, wearing the look the rows are drawn
 * in: under it the looks, then what the headings go by. Both are kept for
 * every window on this computer.
 */
function LinksViewButton() {
  const [look, setLook] = useAtom(outsideLinkLookAtom);
  const [grouping, setGrouping] = useAtom(outsideLinkGroupingAtom);
  const { icon: Current } = LOOKS[look];
  return (
    <Popover>
      <ToolbarTooltip label="View options">
        <PopoverTrigger asChild>
          <button
            aria-label="View options"
            className={cn(HEAD_ICON_BUTTON, "size-8")}
            type="button"
          >
            <Current className="size-4" />
          </button>
        </PopoverTrigger>
      </ToolbarTooltip>
      <PopoverContent align="end" className="w-52 p-1.5" sideOffset={6}>
        <ViewChoices
          choices={OUTSIDE_LINK_LOOKS}
          label="View As"
          onPick={setLook}
          picked={look}
          shown={LOOKS}
        />
        <div className="-mx-1.5 my-1.5 h-px bg-border" />
        <ViewChoices
          choices={OUTSIDE_LINK_GROUPINGS}
          label="Group By"
          onPick={setGrouping}
          picked={grouping}
          shown={GROUPINGS}
        />
      </PopoverContent>
    </Popover>
  );
}

/** One part of the view menu: its name over its choices, one of them picked. */
function ViewChoices<T extends string>({
  choices,
  label,
  onPick,
  picked,
  shown,
}: {
  choices: readonly T[];
  label: string;
  onPick: (choice: T) => void;
  picked: T;
  shown: Record<
    T,
    { icon: ComponentType<{ className?: string }>; label: string }
  >;
}) {
  return (
    <div aria-label={label} className="flex flex-col gap-0.5" role="radiogroup">
      <div className="px-2.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
        {label}
      </div>
      {choices.map((choice) => (
        <ViewOption
          icon={shown[choice].icon}
          isOn={choice === picked}
          key={choice}
          label={shown[choice].label}
          onPick={() => {
            onPick(choice);
          }}
        />
      ))}
    </div>
  );
}
