import { PlaceIcon } from "@/client/components/window/place-icons";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { FileMark } from "./file-mark";
import { FolderMark } from "@/client/components/window/folder-mark";
import { fileAddressOf } from "@/shared/bookmark-address";
import { COMPUTER_ROOT } from "@/shared/computer-href";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { AppIcon } from "@/client/components/window/app-icon";
import { FoldingTrail } from "@/client/components/window/folding-trail";
import {
  PlaceMenu,
  usePlaceMenuProps,
} from "@/client/components/window/place-menu";
import {
  ExtensionPageBadge,
  isExtensionPageUrl,
} from "@/client/components/window/browser-extensions";
import {
  type Content,
  contentOfAddress,
  useContentDrag,
} from "@/client/components/window/drag/content-drag";
import { Omnibar } from "@/client/components/window/omnibar";
import { editField } from "@/client/components/window/omnibar-field";
import { holdOffSelection } from "@/client/lib/hold-off-selection";
import { SiteInfo } from "./site-info";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import { fileUrlOf } from "@/shared/file-url";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type WindowShortcutId } from "@/shared/window-shortcuts";
import { withoutWww, expandHomePath } from "@instrument-org/shared";
import {
  TOOLBAR_CONTROL_CLASSNAME,
  TOOLBAR_FIELD_CLASSNAME,
  TOOLBAR_OUTLINED_BUTTON_CLASSNAME,
  TOOLBAR_WORDS_CLASSNAME,
} from "@/client/components/toolbar-control";
import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { ChartDonutIcon } from "@phosphor-icons/react/ChartDonut";
import { CheckSquareIcon } from "@phosphor-icons/react/CheckSquare";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { LinkBreakIcon } from "@phosphor-icons/react/LinkBreak";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { showChatsInPanel } from "./chats-ask";
import {
  AppChip,
  AppMark,
  appIndexHref,
  appName,
  type BuiltInApp,
} from "./app-chip";
import { BookmarkStar } from "./bookmark-star";
import { useICloudApp, useKnownICloudApps } from "./computer-volumes";
import { ShellContext } from "./shell-context";
import {
  type ICloudApp,
  type LocationCrumb,
  locationChip,
  locationCrumbs,
  locationSeparator,
  type TabLocation,
} from "./tab-location";
import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { keepPaneTopOfRow, PANE_TOP_ROW, usePaneTop } from "./pane-top";
import { TabMenuAtPoint } from "./tab-menu-items";
import { rowFold, type RowFold } from "./tab-row-folds";

/** What the row holds at either end of its field. */
const ROW_END =
  "relative z-1 flex shrink-0 items-center gap-1.5 not-has-[button]:hidden";

/**
 * The row every tab wears: back, forward, a page's reload, home, and where
 * you are.
 *
 * It spans the pane rather than the window, which is the whole point of it.
 * History belongs to a tab: an arrow in the window bar would sit beside a
 * strip that means every tab and read as the window's, and back would be
 * something that could move you between tabs, which is the behavior this
 * replaces.
 *
 * The field says where you are in whatever terms the page has, and says it in
 * parts: the place itself last, and every place it sits under before it, each
 * of those a way there. So a file reaches its folder, an app page reaches Apps,
 * and a task reaches the work, without the row pretending to be a URL bar.
 * Files, a file and the app's own pages set the parts in words, the way a
 * chat's title is set, led by the app they are in, with no box until the
 * pointer is over them; anywhere else a chip ahead of the parts names the app
 * and goes to its index. With the caret the field holds the place's real
 * address to edit. The star keeps the tab's address as a bookmark: after the
 * words, or at the field's end.
 */
export function TabLocationRow({
  address,
  canGoBack,
  canGoForward,
  chat,
  className,
  fieldEnd,
  fieldHint,
  fieldTakesCaret,
  hasField = true,
  isBare = false,
  liveAddress,
  location,
  onBack,
  onForward,
  onSite,
  onVisit,
  placeMenu,
  placeNote,
  tabId,
  reload,
  title,
  trailing,
}: {
  /**
   * The tab's address (`addressOfTab`): what the star keeps. A tab with
   * none has no star.
   */
  address?: string | undefined;
  canGoBack?: boolean;
  canGoForward?: boolean;
  /** What opens a chat beside the tab, at the row's end ahead of the pane's corner (`ChatBesideButton`). */
  chat?: ReactNode;
  className?: string;
  /** What the page says about itself inside the field, at its end, ahead of the app that opens it: its zoom while not 100%. */
  fieldEnd?: ReactNode;
  /** What an empty field shows until it has the caret: the keys that put it there. */
  fieldHint?: ReactNode;
  /** Whether an empty field takes the caret as it arrives (see `Omnibar`). */
  fieldTakesCaret?: boolean;
  /** Whether the row has the field that says where you are; a tab whose own page takes addresses has only the arrows and reload. */
  hasField?: boolean;
  /** Whether the row is clear, with no rule under it: a new tab's, which only hints at a browser. */
  isBare?: boolean;
  /** The address of the page up as it stands, read when the field is pressed: a page's file, with wherever the page has gone in itself. */
  liveAddress?: () => string | undefined;
  location: TabLocation;
  /** Back through what the thing up has been at, drawn with forward; a row over a screen that is the tab's own route leaves both to the window's bar. */
  onBack?: () => void;
  onForward?: () => void;
  /** Where a site typed into the field goes on this tab, when not a new tab of its own. */
  onSite?: (url: string) => void;
  /** Where a screen typed into the field goes, for a row over a tab the router does not follow. */
  onVisit?: (href: string) => void;
  /** What acts on the place, after its star: Files' ⋯, a file's ⋮. */
  placeMenu?: ReactNode;
  /** What the row says of the place after its menu: a file's versions. */
  placeNote?: ReactNode;
  /** The group's tab the row is over, beside which the site card asks for skills. */
  tabId?: string;
  /** A page's reload, beside the arrows where a browser keeps it. */
  reload?: ReactNode;
  /** What a bookmark of the tab is called until renamed; the place's own name unless given (a page's title). */
  title?: string | undefined;
  /** What this page can do with itself, held at the row's right edge. */
  trailing?: ReactNode;
}) {
  const top = usePaneTop();
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (rowRef.current) {
      keepPaneTopOfRow(rowRef.current, top);
    }
  });
  // The web's start is where an address is typed: its field is empty and
  // takes the caret, as a new tab's does, with nothing to star.
  const isWebStart =
    location.kind === "builtin" && location.screen === "browser";
  const place = isWebStart ? "" : locationText(location, address);
  const isWords = readsInWords(location);
  const iCloudApps = useKnownICloudApps();
  // Whether the field's words have the caret, where a press selects in them
  // rather than carrying the address out.
  const [isEditing, setIsEditing] = useState(false);
  // Where the field was right-clicked for the tab's menu, while it is up.
  const [tabMenuAt, setTabMenuAt] = useState<{ x: number; y: number }>();
  const fieldKey = `${location.kind}:${place}`;
  // The field's key from when words were typed into it until the caret
  // leaves them: a place that changes under words half typed, as a page its
  // own redirect or an agent's press moves on does, leaves them as they are.
  const [typedIn, setTypedIn] = useState<string | null>(null);
  const addressTitle = title || bookmarkTitleOf(location, iCloudApps);
  // A folder goes as a link to it, never as the folder, which a drop on the
  // desktop would copy whole.
  const fieldContent: Content | undefined =
    address === undefined || address === ""
      ? undefined
      : location.kind === "folder"
        ? { kind: "link", title: addressTitle, url: address }
        : contentOfAddress(address, addressTitle);
  // A press on the field is a click that edits it, so a link drags out of
  // it only once held. A web page's drags from its site button alone, as a
  // browser's does (`SiteInfo`).
  const fieldDrag = useContentDrag(
    location.kind === "page" ? undefined : fieldContent,
    {
      afterHold: true,
      isOff: isEditing,
      tab: tabId,
    },
  );
  // The words at rest, which take the field's box only under the pointer
  // and are as wide as they are; with the caret they are the field, as wide
  // as the row lets it be.
  const isResting = isWords && !isEditing;
  // The room after the words, which a fold of them gives back to.
  const [spare, setSpare] = useState<HTMLDivElement | null>(null);
  // The Bookmarks page has no star, since it can't keep itself.
  const isBookmarks =
    location.kind === "builtin" && location.screen === "bookmarks";
  const star = address && !isWebStart && !isBookmarks && (
    <BookmarkStar
      address={address}
      isFolding
      isOnBar={isWords}
      // The title is the page's still up, while the one typed is coming.
      title={
        (location.kind === "page" && location.isComing ? "" : title) ||
        bookmarkTitleOf(location, iCloudApps)
      }
    />
  );
  return (
    <div
      // A container, so what a screen or a page draws into the row can give
      // up its words for its mark when the row is narrow, and a group, so
      // its controls fold only where its menu lists them (`ROW_FOLDS`).
      className={cn(
        "group/tabrow window-controls @container/tabrow flex h-10 shrink-0 items-center gap-1.5",
        // A new tab's row is clear and unruled, so the page's ground runs
        // up into it.
        !isBare && "border-b border-border bg-background",
        // The sidebar toggle's slot brings its own inset, so the toggle
        // stands where it does at the start of a strip.
        // A 28px control at either end sits 6px in, as far as from the
        // pane's top.
        top?.lead ? "pl-0" : "pl-1.5",
        "pr-1.5",
        PANE_TOP_ROW,
        className,
      )}
      data-tab-location=""
      ref={rowRef}
    >
      {/* Over the field, which runs under both ends of the row while a
        slide has the row wider than its frame. */}
      <div
        className={cn(ROW_END, !isBare && "bg-background")}
        {...{ [FOLLOWS_SLIDE]: "start" }}
      >
        {top?.lead}
        {/* Back, forward and a page's reload together, the way a browser
          keeps them. */}
        <div className="flex shrink-0 items-center gap-0.5 not-has-[button]:hidden">
          {onBack && onForward && (
            <>
              <TabRowControl
                chord="back"
                disabled={!canGoBack}
                icon={<ArrowLeftIcon className="size-4" />}
                label="Back"
                onClick={onBack}
              />
              <TabRowControl
                chord="forward"
                disabled={!canGoForward}
                fold="forward"
                icon={<ArrowRightIcon className="size-4" />}
                label="Forward"
                onClick={onForward}
              />
            </>
          )}
          {reload}
        </div>
      </div>
      {/* The box is the field everywhere the place itself is not: a press on
        one of the places you are under goes there, and a press anywhere else,
        edge to edge, puts the caret in the input the way a browser's address
        bar does. Its fill is `--field-fill` (`TOOLBAR_FIELD_CLASSNAME`). It
        is never narrower
        than the marks at its ends with a few letters between, the zoom's
        too while it shows, so a row with no room left runs out past its
        end rather than drawing the field's marks over its neighbors; as a
        container its width never comes from what it holds. Words at rest
        are as wide as they are, down to their mark and a letter or two. */}
      {hasField ? (
        <div
          className={cn(
            "group/field relative flex cursor-text items-center [-webkit-app-region:no-drag]",
            isResting
              ? cn(TOOLBAR_WORDS_CLASSNAME, "min-w-12 gap-1.5 px-1 text-sm")
              : cn(
                  TOOLBAR_FIELD_CLASSNAME,
                  "@container/field min-w-26 flex-1 gap-2 px-3 text-[13px] has-[[data-field-zoom]]:min-w-36",
                  // The star sits at the field's end, with room to breathe
                  // inside the curve.
                  address && !isWords && "pr-2",
                ),
          )}
          data-address-field=""
          {...(isResting && { [FOLLOWS_SLIDE]: "start" })}
          {...fieldDrag}
          onContextMenu={(event) => {
            // A side with no strip has no tab to right-click, so the field
            // raises the tab's menu, where no part of the place raised its
            // own and the words are not being edited.
            if (!top || isEditing || event.defaultPrevented) {
              return;
            }
            event.preventDefault();
            setTabMenuAt({ x: event.clientX, y: event.clientY });
          }}
          onBlur={(event) => {
            if (event.target instanceof HTMLInputElement) {
              setIsEditing(false);
              setTypedIn(null);
            }
          }}
          onInput={(event) => {
            if (event.target instanceof HTMLInputElement) {
              setTypedIn((was) => was ?? fieldKey);
            }
          }}
          onFocus={(event) => {
            if (event.target instanceof HTMLInputElement) {
              setIsEditing(true);
            }
          }}
          onPointerDown={(event) => {
            // Only a primary press edits: a right press on the place is its
            // menu, and so is a Control press on a Mac.
            if (event.button !== 0 || (event.ctrlKey && isMacOS())) {
              return;
            }
            // A press on a menu a part of the place opened reaches here
            // through React's tree though it is drawn outside the box, and
            // is the menu's alone.
            if (
              event.target instanceof Node &&
              !event.currentTarget.contains(event.target)
            ) {
              return;
            }
            const input = event.currentTarget.querySelector("input");
            // While the words are being edited, a press selects in them.
            if (input && document.activeElement === input) {
              return;
            }
            // The press either carries the address out or is a click that
            // edits the field, and a selection Blink starts from it (a move
            // before a link's hold, or after a file's drag) runs on past the
            // field over the page.
            if (event.target !== input) {
              holdOffSelection();
            }
            // Anywhere else in the field, the chip and the place's parts
            // included, a press that moves carries what the address names
            // out by the system's drag (`fieldDrag`), the file itself for a
            // file or folder and the link, once the press is held, for
            // anything but a web page; one that goes nowhere is a click, which
            // edits the field or does what the part pressed does.
            fieldDrag.onPointerDown?.(event);
            if (
              !input ||
              event.target === input ||
              (event.target instanceof Element &&
                event.target.closest("button"))
            ) {
              return;
            }
            // A canceled press never becomes the system's drag, so only a
            // field with nothing to carry keeps the press to itself. A link
            // turns draggable only as the press is held, so it counts as
            // carried from the start.
            if (fieldContent?.kind !== "link" && !fieldDrag.draggable) {
              event.preventDefault();
            }
            editOnClick(input, event);
          }}
        >
          <Omnibar
            {...(fieldHint === undefined ? {} : { hint: fieldHint })}
            {...(fieldTakesCaret === undefined
              ? {}
              : { takesCaret: fieldTakesCaret })}
            initial={place}
            // The field starts over whenever the place changes, a new tab
            // turning into a chat among them, once nothing is being typed
            // into it.
            key={typedIn ?? fieldKey}
            {...(liveAddress ? { liveAddress } : {})}
            location={location}
            onSent={() => {
              setTypedIn(null);
            }}
            {...(onSite ? { onSite } : {})}
            {...(onVisit ? { onVisit } : {})}
            resting={
              location.kind === "newTab" ||
              location.kind === "newChat" ||
              isWebStart ? undefined : (
                <Field
                  location={location}
                  spare={spare}
                  title={title || bookmarkTitleOf(location, iCloudApps)}
                  {...(onVisit ? { onVisit } : {})}
                  {...(tabId === undefined ? {} : { tabId })}
                />
              )
            }
          />
          {fieldEnd}
          {!isWords && star}
        </div>
      ) : (
        <div className="flex-1" />
      )}
      {/* After the words, what acts on the place they name: its star, then
          its menu. */}
      {hasField && isWords && (
        <div
          className="flex shrink-0 items-center gap-0.5 not-has-[button]:hidden"
          {...(isResting && { [FOLLOWS_SLIDE]: "start" })}
        >
          {star}
          {placeMenu}
        </div>
      )}
      {hasField && isWords && placeNote}
      {hasField && isResting && <div className="flex-1" ref={setSpare} />}
      <div
        className={cn(ROW_END, !isBare && "bg-background")}
        {...{ [FOLLOWS_SLIDE]: "end" }}
      >
        {trailing}
        {chat}
        {top?.corner}
      </div>
      {top && (
        <TabMenuAtPoint
          at={tabMenuAt}
          onDismiss={() => {
            setTabMenuAt(undefined);
          }}
        >
          {top.tabMenu(title || bookmarkTitleOf(location, iCloudApps))}
        </TabMenuAtPoint>
      )}
    </div>
  );
}

/**
 * Chat at the end of a page's, a folder's, a file's or the web start's row,
 * its one word button, before the pane's corner: a new chat beside the tab,
 * the one way the row offers to split. A narrow row keeps the bubble alone,
 * and a narrower one folds it into its ⋮ menu (`ROW_FOLDS`).
 */
export function ChatBesideButton({ onClick }: { onClick: () => void }) {
  const fold = rowFold("chat");
  return (
    <ToolbarTooltip chord="newTabInSplit" label="New Chat in Split">
      <button
        aria-label="Chat"
        className={cn(
          TOOLBAR_OUTLINED_BUTTON_CLASSNAME,
          "cursor-default pr-2.5 pl-2 not-last:mr-1 @max-[36rem]/tabrow:px-1.75",
          fold.className,
        )}
        data-row-fold={fold["data-row-fold"]}
        onClick={onClick}
        type="button"
      >
        <ChatCircleIcon
          className="size-3.5 shrink-0 text-foreground/50"
          weight="fill"
        />
        <span className="@max-[36rem]/tabrow:sr-only">Chat</span>
      </button>
    </ToolbarTooltip>
  );
}

/**
 * One of the row's own controls: a mark, what it is called, and what it
 * does, with the chord that does the same in the tooltip where it has one.
 * `word` is shown after the mark, where the mark alone would not say enough.
 * `fold` names the rung at which a narrow row gives it up to its ⋮ menu
 * (`ROW_FOLDS`). `dragsWindow` is for a control with nothing of its own to
 * drag: on a Mac a press on it that moves moves the window, as the row
 * around it does.
 */
export function TabRowControl({
  chord,
  disabled,
  dragsWindow = false,
  fold,
  icon,
  label,
  onClick,
  word,
}: {
  chord?: WindowShortcutId;
  disabled: boolean;
  dragsWindow?: boolean;
  fold?: RowFold;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  word?: string;
}) {
  const folds = fold ? rowFold(fold) : undefined;
  const windowDrag = useWindowDragPress();
  return (
    <ToolbarTooltip chord={chord} label={label}>
      <button
        data-row-fold={folds?.["data-row-fold"]}
        className={cn(
          TOOLBAR_CONTROL_CLASSNAME,
          folds?.className,
          word === undefined
            ? "grid size-7 place-items-center"
            : "flex h-7 items-center gap-1.5 pr-2.5 pl-2 text-[13px] font-medium",
        )}
        disabled={disabled}
        onClick={(event) => {
          if (!windowDrag.endedInDrag(event)) {
            onClick();
          }
        }}
        {...(dragsWindow
          ? {
              onPointerDown: windowDrag.onPointerDown,
              onPointerMove: windowDrag.onPointerMove,
            }
          : {})}
        type="button"
      >
        {icon}
        {word}
      </button>
    </ToolbarTooltip>
  );
}

/** The mark and the words, which is all that changes between page types. */
function Field({
  location,
  onVisit,
  spare,
  tabId,
  title,
}: {
  location: TabLocation;
  onVisit?: (href: string) => void;
  /** The room after words at rest, which their trail takes as it unfolds (`FoldingTrail`'s `spare`). */
  spare: HTMLElement | null;
  tabId?: string;
  /** What the place is called, which its link carries when it is dragged out. */
  title: string;
}) {
  // The disks the sidebar lists, which name where a path outside the home
  // folder starts. Asked for only where a path is on screen, and answered
  // from the same cache the folder browser reads.
  const places = useQuery(
    rpcClient.workspace.computer.places.queryOptions({
      enabled: location.kind === "file" || location.kind === "folder",
    }),
  );
  const gesturesFor = useGesturesFor();
  const placeMenuProps = usePlaceMenuProps();
  // The app an iCloud container is named by, as Files names its folder.
  const iCloudApp = useICloudApp(
    location.kind === "file" || location.kind === "folder" ? location.path : "",
  );
  const crumbs = locationCrumbs(location, {
    home: window.api.homeDir,
    iCloudApp,
    ...(places.data ? { volumes: places.data.volumes } : {}),
  });
  const chip = locationChip(location);
  const toAppIndex = useAppIndexPress(chip, onVisit);
  if (location.kind === "newTab") {
    return (
      <>
        {locationMark(location)}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          Search or open a file
        </span>
      </>
    );
  }
  const isWords = readsInWords(location);
  // A built-in page at its start is the chip alone.
  if (chip && crumbs.length === 0 && !isWords) {
    return (
      <>
        <FieldChip app={chip} {...(onVisit ? { onVisit } : {})} />
        <span className="flex-1" />
      </>
    );
  }
  // A debug page's address is said whole, as a page's is: what every debug
  // page shares quiet, the page's own part loud.
  if (location.kind === "debug") {
    const { lead, rest } = splitDebugAddress(location.address);
    return (
      <>
        {locationMark(location)}
        <span className="min-w-0 flex-1 truncate select-text">
          <span className="text-muted-foreground">{lead}</span>
          {rest}
        </span>
      </>
    );
  }
  // A page that doesn't exist says the address it was asked for, as typed.
  if (location.kind === "missing") {
    return (
      <>
        {locationMark(location)}
        <span className="min-w-0 flex-1 truncate select-text">
          {location.address}
        </span>
      </>
    );
  }
  if (location.kind === "page") {
    // An address is one thing you type rather than a trail you walk, so it is
    // said whole: the host quiet, the part of it you are reading loud. An
    // extension's own page keeps its scheme, which is what says whose it is.
    const isExtensionPage = isExtensionPageUrl(location.url);
    const { host, rest } = splitUrl(location.url, {
      withScheme: isExtensionPage,
    });
    return (
      <>
        {location.isComing ? (
          // In the site control's place, and no control: what is known of a
          // site, its connection above all, is known once its page is here.
          <span className="-ml-1.5 grid size-6 shrink-0 place-items-center text-foreground/60">
            <GlobeIcon aria-hidden className="size-3.5" />
          </span>
        ) : isExtensionPage ? (
          <ExtensionPageBadge url={location.url} />
        ) : (
          <SiteInfo
            onVisit={onVisit}
            tabId={tabId}
            title={title}
            url={location.url}
          />
        )}
        <span className="min-w-0 flex-1 truncate select-text">
          <span className="text-muted-foreground">{host}</span>
          {rest}
        </span>
      </>
    );
  }
  const isPath = location.kind === "file" || location.kind === "folder";
  // Set in words, one of the app's pages starts at the app it is in, by its
  // name, which goes to the app's index as the chip does. A path starts at
  // its place: Files' folder before it is the press to Files' index.
  const appWords = isWords && chip && !isPath ? 1 : 0;
  const words =
    appWords === 1 && chip ? [{ label: appName(chip) }, ...crumbs] : crumbs;
  const last = words.length - 1;
  // Where the chip or the app's name leads, the location's own mark moves
  // beside its name, so two marks never sit side by side.
  const itemMark = chip ? locationItemMark(location) : null;
  // A text separator, padded so the names on either side of it stand as
  // far from it as the mark does from the first.
  const separator = (
    <span className="mx-0.5 shrink-0 text-foreground/30">
      {locationSeparator(location, window.api.homeDir)}
    </span>
  );
  // What a press on a part does: one of the app's own pages is a step back
  // out on this tab, since the window would only bring up the page's tab as
  // it is, the one tab it keeps for it; anything else opens as its row does.
  const openOf = (crumb: LocationCrumb) => {
    const open = (
      crumb.to ? gesturesFor(crumb.to) : undefined
    )?.destinations.find((destination) => destination.id === "open");
    if (!open) {
      return undefined;
    }
    return () => {
      if (onVisit && crumb.to?.kind === "screen" && crumb.path === undefined) {
        onVisit(crumb.to.href);
      } else {
        open.run();
      }
    };
  };
  const crumbAt = (crumb: LocationCrumb, index: number, content: ReactNode) => {
    const isHere = index === last;
    if (index < appWords) {
      return toAppIndex && !isHere ? (
        <button
          className={CRUMB_BUTTON}
          data-app-chip={chip}
          onClick={toAppIndex}
          type="button"
        >
          {content}
        </button>
      ) : (
        <span
          className={cn(
            "flex items-center px-1",
            !isHere && "text-muted-foreground",
          )}
        >
          {content}
        </span>
      );
    }
    const gestures = crumb.to ? gesturesFor(crumb.to) : undefined;
    const open = openOf(crumb);
    // A part of a path on the computer offers what the sidebar offers for a
    // place, the last one included: a press there still opens the field, and
    // its pill shows only while its menu is up.
    const menu =
      crumb.path === undefined ? undefined : (
        <PlaceMenu
          {...placeMenuProps(
            crumb.path,
            isHere && location.kind === "file" ? "file" : "folder",
          )}
        />
      );
    const part = open ? (
      <button
        className={CRUMB_BUTTON}
        onAuxClick={gestures?.onAuxClick}
        onClick={(event) => {
          // A click with Command or Shift opens the part in a tab of its
          // own, as it does on any row that opens something.
          gestures?.opening(open).onClick(event);
        }}
        {...(menu ? {} : { onContextMenu: gestures?.onContextMenu })}
        type="button"
      >
        {content}
      </button>
    ) : (
      <span
        className={cn(
          "flex items-center px-1 select-text",
          // Every part above where you are is quiet.
          !isHere && "text-muted-foreground",
          menu && "rounded data-[state=open]:bg-foreground/8",
        )}
      >
        {content}
      </span>
    );
    return menu ? (
      <ContextMenu>
        <ContextMenuTrigger asChild>{part}</ContextMenuTrigger>
        {menu}
      </ContextMenu>
    ) : (
      part
    );
  };
  return (
    <>
      {isWords && chip ? (
        <WordsMark app={chip} {...(isPath ? { onPress: toAppIndex } : {})} />
      ) : chip ? (
        <FieldChip app={chip} nameFolds {...(onVisit ? { onVisit } : {})} />
      ) : (
        <LocationMark location={location} />
      )}
      {/* The parts pulled out to the box's own edge, so the place reads from
          where it read before there was anything to press. Set in words,
          they are as wide as they are. */}
      <FoldingTrail
        className={cn("-mx-1", !isWords && "flex-1")}
        // A file's or folder's name loses its middle, as the Finder cuts
        // one; a title keeps its start.
        cutsAtEnd={() => !isPath}
        foldedMenu={(indexes) =>
          indexes.map((at) => {
            const crumb = words[at];
            const press = at < appWords ? toAppIndex : crumb && openOf(crumb);
            return crumb ? (
              <DropdownMenuItem
                disabled={!press}
                key={`${String(at)}:${crumb.label}`}
                onSelect={press}
              >
                {isPath ? (
                  <SystemFolderIcon className="size-4 shrink-0" />
                ) : null}
                <span className="min-w-0 flex-1 truncate">{crumb.label}</span>
              </DropdownMenuItem>
            ) : null;
          })
        }
        // A path's folders are names alone, the chip or the lead mark being
        // its one mark, so they fold into ··· rather than to marks.
        foldsUnmarked={isPath}
        labelClassName="px-1"
        labels={words.map((crumb) => crumb.label)}
        mark={(at) => (at === last ? itemMark : null)}
        // Where you are reads loud, every folder above it quiet.
        nameClassName={(at) =>
          (isPath || isWords) && at === last ? "font-medium" : undefined
        }
        part={(at, content) => {
          const crumb = words[at];
          return crumb ? crumbAt(crumb, at, content) : null;
        }}
        separator={separator}
        {...(isWords ? { spare } : {})}
      />
    </>
  );
}

/**
 * The mark of the place, which drags it out of the window with the rest of
 * the field (`fieldDrag`), the way a Mac window's title bar icon does.
 */
function LocationMark({ location }: { location: TabLocation }) {
  if (!draggedHostPath(location)) {
    return locationMark(location);
  }
  return (
    <span className="flex shrink-0 cursor-default items-center">
      {locationMark(location)}
    </span>
  );
}

/** How far a press may stray and still be a click that edits the field. */
const CLICK_SLOP_PX = 20;

/**
 * Puts the caret in the field once a press on it ends as a click: not once
 * it has become a drag, which takes the release (`pointercancel` for a
 * link's, nothing at all for a file's), and not past the next press.
 */
function editOnClick(input: HTMLInputElement, press: React.PointerEvent) {
  const stop = () => {
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("pointerdown", stop, { capture: true });
  };
  const up = (event: PointerEvent) => {
    stop();
    if (
      Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) <
      CLICK_SLOP_PX
    ) {
      editField(input);
    }
  };
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("pointerdown", stop, { capture: true });
}

/** A part of the place that goes somewhere when pressed, quiet until the pointer is on it. */
const CRUMB_BUTTON =
  "flex cursor-default items-center rounded px-1 py-0.5 text-muted-foreground hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground";

/**
 * What a press on the app a place is in does: goes to the app's index
 * (`appIndexHref`) the way a file's folders go to each folder, and Chat's to
 * every chat in the side panel: on this tab,
 * through `onVisit`, which puts what a chat's tab goes to in a tab after it.
 * A row with no `onVisit` has Files' and Apps' do what the rail's own entry
 * does: the place, at its root when the window is already in it.
 */
function useAppIndexPress(
  app: BuiltInApp | undefined,
  onVisit: ((href: string) => void) | undefined,
) {
  const shell = useContext(ShellContext);
  if (app === undefined) {
    return undefined;
  }
  const index = appIndexHref(app);
  const place = app === "apps" ? "apps" : app === "files" ? "files" : undefined;
  return app === "chat"
    ? () => {
        showChatsInPanel();
      }
    : onVisit && index !== undefined
      ? () => {
          onVisit(index);
        }
      : shell && place
        ? () => {
            shell.goToPlace(place);
          }
        : undefined;
}

/** The chip at the field's start, which goes to the app's index (`useAppIndexPress`). */
function FieldChip({
  app,
  nameFolds = false,
  onVisit,
}: {
  app: BuiltInApp;
  /** A name follows the chip, which keeps the room in a narrow field. */
  nameFolds?: boolean;
  onVisit?: (href: string) => void;
}) {
  const onPress = useAppIndexPress(app, onVisit);
  return (
    <AppChip
      app={app}
      nameFolds={nameFolds}
      {...(onPress ? { onPress } : {})}
    />
  );
}

/**
 * The mark that leads where you are set in words: Files' own folder for a
 * path on the computer, and the page's own mark for one of the app's pages.
 * With `onPress`, it goes to the app's index.
 */
function WordsMark({
  app,
  onPress,
}: {
  app: BuiltInApp;
  onPress?: (() => void) | undefined;
}) {
  const mark =
    app === "files" ? (
      // A filled folder 12px tall reads smaller than the line marks beside
      // it, so the words draw it 1px taller than rows and tabs do.
      <FileSystemFolderGlyph className="h-3.25 w-auto shrink-0" />
    ) : (
      <AppMark app={app} className="size-4 text-muted-foreground" />
    );
  return onPress ? (
    <button
      aria-label={appName(app)}
      className="-mx-1 flex shrink-0 cursor-default items-center rounded px-1 py-1 hover:bg-foreground/8"
      data-app-chip={app}
      onClick={onPress}
      type="button"
    >
      {mark}
    </button>
  ) : (
    mark
  );
}

/**
 * Whether where you are is set in words rather than in a field: Files, a
 * file and the app's own pages. A web page and the web's start are an
 * address, and Extensions is the browser's own page, in its field as Chrome
 * shows its own; a new tab and a new chat are nowhere yet, and a chat, a task,
 * a debug page and a page that doesn't exist keep the field.
 */
function readsInWords(location: TabLocation) {
  switch (location.kind) {
    case "app":
    case "apps":
    case "file":
    case "folder": {
      return true;
    }
    case "builtin": {
      return location.screen !== "browser" && location.screen !== "extensions";
    }
    case "chat":
    case "chats":
    case "context":
    case "debug":
    case "missing":
    case "newChat":
    case "newTab":
    case "page":
    case "task": {
      return false;
    }
  }
}

/**
 * The location's own mark where it sits beside its name: the app's icon, the
 * file's mark, still dragged out from there, and a task's box. A folder has
 * none, being a name in a trail of names, and nor does a place the chip
 * already marks (a chat, a built-in page).
 */
function locationItemMark(location: TabLocation): ReactNode {
  if (
    location.kind === "chat" ||
    location.kind === "chats" ||
    location.kind === "builtin" ||
    location.kind === "apps" ||
    location.kind === "newChat" ||
    location.kind === "folder"
  ) {
    return null;
  }
  return <LocationMark location={location} />;
}

/** The file or folder on disk a location's mark stands for, if it is one. */
function draggedHostPath(location: TabLocation) {
  if (location.kind === "file") {
    return location.path;
  }
  // The recents and the disks are no one folder.
  if (
    location.kind === "folder" &&
    location.path !== "" &&
    location.path !== COMPUTER_ROOT
  ) {
    return location.hostPath ?? location.path;
  }
  return undefined;
}

/** What the place is drawn with, ahead of its name. */
function locationMark(location: TabLocation): ReactNode {
  switch (location.kind) {
    case "app": {
      return (
        <span className="flex size-3.5 shrink-0 items-center justify-center [&_img]:size-3.5 [&_svg]:size-3.5">
          <AppIcon
            icon={location.icon}
            name={location.name}
            site={location.site}
            size="sm"
          />
        </span>
      );
    }
    case "apps": {
      return (
        <PlaceIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          place="apps"
        />
      );
    }
    case "builtin": {
      return <AppMark app={location.screen} />;
    }
    case "chat":
    case "chats":
    case "newChat": {
      return <AppMark app="chat" />;
    }
    case "debug": {
      return <CodeIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    }
    case "missing": {
      return (
        <LinkBreakIcon className="size-3.5 shrink-0 text-muted-foreground" />
      );
    }
    case "file": {
      // A file wears its own type's mark, the way a site wears a favicon: it
      // is the one thing about a file you can tell before opening it.
      return (
        <FileMark
          className="size-4"
          hostPath={location.path}
          name={location.name}
        />
      );
    }
    case "folder": {
      return <FolderMark path={location.path} />;
    }
    case "newTab": {
      return (
        <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted-foreground" />
      );
    }
    // A page says nothing about its connection unless it is bad news; see
    // ConnectionBadge.
    case "page": {
      return null;
    }
    // A task is under the list it was opened from, the way an app page is
    // under Apps: the list wears the mark the chat's menu opens it with, and
    // one task a single box of it.
    case "task": {
      return (
        <CheckSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
      );
    }
    case "context": {
      return (
        <ChartDonutIcon className="size-3.5 shrink-0 text-muted-foreground" />
      );
    }
  }
}

/**
 * What the field holds when it is edited: the address of what is up, which
 * opens it again from any field. A page's is its URL, a file's and a folder's
 * the `file://` one a browser opens them at, and a place of the app's own its
 * `instrument://` one (`address`, the tab's). The recents, the disks and a
 * new tab have none, and open empty.
 */
function locationText(location: TabLocation, address: string | undefined) {
  switch (location.kind) {
    case "app":
    case "apps":
    case "builtin":
    case "chat":
    case "chats":
    case "context":
    case "newChat":
    case "newTab":
    case "task": {
      return address ?? "";
    }
    // A file is at its `file://` address, the one a browser opens it at, so
    // what is copied from the field carries over to one as it stands.
    case "file": {
      return fileUrlOf(expandHomePath(location.path, window.api.homeDir));
    }
    case "folder": {
      return location.path === "" || location.path === COMPUTER_ROOT
        ? ""
        : fileAddressOf(
            location.hostPath ??
              expandHomePath(location.path, window.api.homeDir),
            { isFolder: true },
          );
    }
    case "page": {
      return location.url;
    }
    // A debug page's own address, which the field opens again, and the
    // address a page that doesn't exist was asked for.
    case "debug":
    case "missing": {
      return location.address;
    }
  }
}

/** What a bookmark of the place is called until it is renamed: the name the field shows it by. */
function bookmarkTitleOf(
  location: TabLocation,
  iCloudApps: readonly ICloudApp[],
): string {
  switch (location.kind) {
    case "builtin": {
      return location.part === undefined
        ? appName(location.screen)
        : `${appName(location.screen)} › ${location.part}`;
    }
    case "file":
    case "folder": {
      return (
        locationCrumbs(location, { home: window.api.homeDir, iCloudApps }).at(
          -1,
        )?.label ?? location.path
      );
    }
    case "page": {
      return splitUrl(location.url).host;
    }
    case "app":
    case "apps":
    case "chat":
    case "chats":
    case "context":
    case "debug":
    case "missing":
    case "newChat":
    case "newTab":
    case "task": {
      return (
        locationCrumbs(location, { home: window.api.homeDir }).at(-1)?.label ??
        appName(locationChip(location) ?? "")
      );
    }
  }
}

/** A debug page's address as the part every one shares and the page's own. */
function splitDebugAddress(address: string) {
  const at = address.indexOf("/", address.indexOf("://") + 3);
  return at === -1
    ? { lead: address, rest: "" }
    : { lead: address.slice(0, at), rest: address.slice(at) };
}

/** The host quiet, the path loud: the part of an address you are reading. */
function splitUrl(url: string, { withScheme = false } = {}) {
  try {
    const parsed = new URL(url);
    return {
      host: withScheme
        ? `${parsed.protocol}//${parsed.host}`
        : withoutWww(parsed.host),
      // The bare root is left off, the way a browser leaves it off, unless a
      // query follows it and would otherwise hang off the host.
      rest:
        parsed.pathname === "/" && !parsed.search
          ? ""
          : `${parsed.pathname}${parsed.search}`,
    };
  } catch {
    return { host: url, rest: "" };
  }
}
