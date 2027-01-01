import { BrowserDownloadsButton } from "@/client/components/window/browser-downloads";
import { BrowserExtensionButtons } from "@/client/components/window/browser-extension-buttons";
import { BrowserFindCard } from "@/client/components/window/browser-find-card";
import { BrowserPageMenu } from "@/client/components/window/browser-page-menu";
import {
  PageDialogOver,
  useGuestPageDialog,
} from "@/client/components/window/browser-page-dialog";
import {
  CertificateErrorNotice,
  CertificatePickerSheet,
  SignInSheet,
  useGuestCertificateRequest,
  useGuestSignIn,
} from "@/client/components/window/browser-guest-security";
import {
  ScreenShareSheet,
  useGuestScreenShare,
} from "@/client/components/window/browser-screen-share";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { Button } from "@/client/components/ui/button";
import { Delayed } from "@/client/components/ui/delayed";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/client/components/ui/input-group";
import { Spinner } from "@/client/components/ui/spinner";
import { WindowContext } from "@/client/components/window/context";
import { LoadProgress } from "@/client/components/window/load-progress";
import { useReloadOrStop } from "@/client/components/window/reload-or-stop";
import { TabRowControl } from "@/client/components/window/tab-location-row";
import {
  ZoomLevelMenu,
  ZoomStepperControl,
} from "@/client/components/zoom-controls";
import { useBrowserFind } from "@/client/hooks/use-browser-find";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { useBrowserSlot } from "@/client/hooks/use-browser-slot";
import {
  FOLLOWS_SLIDE,
  WIDEST_THROUGH_SLIDE,
} from "@/client/lib/page-width-hold";
import { useIsGuestCovered } from "@/client/hooks/use-guest-covered";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { useGuestNavigation } from "@/client/hooks/use-guest-navigation";
import { openInAppTargetOfUrl } from "@/client/hooks/use-open-in-app";
import { useIsTaskPageVisible } from "@/client/hooks/use-task-page-visible";
import {
  agentZoomOf,
  getGuest,
  type GuestEventMap,
  stepPage,
} from "@/client/lib/browser-pool";
import { emulatedDevicesAtom } from "@/client/lib/emulated-devices";
import { PageZoomStepper } from "@/client/components/window/page-menu-items";
import {
  type LocatedPath,
  locateTypedPath,
  missedPathNotice,
  typedPathHere,
} from "@/client/lib/locate-typed-path";
import {
  resolveUrlOrSearch,
  webSearchUrl,
} from "@/shared/resolve-url-or-search";
import { leaveField } from "@/client/lib/keyboard-home";
import {
  showInFolder,
  showInFolderLabel,
  useOpenInFiles,
} from "@/client/lib/show-in-files";
import {
  type FailedLoad,
  failedLoadCopy,
  mayBeLocalNetworkRefusal,
  isEmptyResponseDocument,
  isResponseDocument,
  READ_RESPONSE_DOCUMENT,
} from "@/client/lib/failed-load-copy";

import { useTabsAtom } from "@/client/components/window/window-tabs";
import {
  type PageCover,
  pageCoverOf,
} from "@/client/components/window/page-cover";
import { type TypedPath } from "@/shared/typed-path";
import { fileHref } from "@/shared/computer-href";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { shownName, APP_NAME } from "@instrument-org/shared";
import { toast } from "@/client/lib/toast";
import {
  type FeedbackWriteup,
  openReportDialog,
} from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import {
  type PageErrorAction,
  PageErrorLayout,
} from "@/client/components/window/page-error-layout";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { heardAgainFor } from "@/client/lib/person-present";
import { safe } from "@orpc/client";
import {
  BROWSER_ZOOM_MAX,
  BROWSER_ZOOM_MIN,
  isCertificateError,
} from "@/shared/browser";
import { WINDOW_MENU_SHORTCUTS } from "@/shared/window-shortcuts";
import { steppedZoom } from "@/shared/zoom";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { PageSoundButton } from "./page-media-mark";
import { BusyPageBar, useBusyPages } from "./page-busy-mark";
import { ShellContext } from "./shell-context";
import { PageCaptureMark } from "@/client/components/window/page-capture-mark";
import { PageLocationMark } from "@/client/components/window/page-location-mark";
import {
  PageHangDialog,
  useGuestPageHang,
} from "@/client/components/window/browser-page-hang";
import { createPortal } from "react-dom";
import { tabCarryViewAtom } from "@/client/components/window/tab-carry-view";
import {
  ReturningPagePicture,
  useReturningPage,
} from "@/client/components/window/returning-page-picture";
import { LinkAddressBubble } from "@/client/components/window/link-address-bubble";
import { PageComment } from "@/client/components/window/page-comment";

/** How many times a page on screen is opened inside `AUTO_OPEN_WINDOW_MS` before its crashing is shown instead. */
const AUTO_OPENS = 3;
const AUTO_OPEN_WINDOW_MS = 30_000;

/**
 * A page of the in-app browser, hosted in the artifact panel. The guest `<webview>`
 * lives in the body-mounted pool; {@link useBrowserSlot} measures a slot and
 * tells the pool to show the guest over it while the panel is visible, plus
 * navigation controls and an overflow menu (zoom, open externally, copy URL).
 * Either the user (via `browser.open`, fired on mount) or the agent's
 * `agent-browser` command can create the guest; both drive the same target.
 * While the guest is being created or after it's reaped, `active` is false and
 * we show a status body.
 */
export function BrowserPanel({
  active,
  chrome = true,
  className,
  focusAddress = true,
  insideOverlay = false,
  layer,
  layoutWidth,
  onEditSource,
  relayoutKey,
  restoreUrl,
  tabId,
  targetId,
}: {
  active: boolean;
  /**
   * Where the bar goes: over the page as its own row, nowhere, or into
   * elements the window keeps for it. Drawn there it loses the arrows and
   * the address, which that row has of its own; reload goes beside the
   * row's arrows (`reloadInto`), the page's state into the address field
   * (`fieldInto`), and the page's controls and menu to its end.
   */
  chrome?:
    | boolean
    | {
        fieldInto?: HTMLElement | null;
        into: HTMLElement | null;
        reloadInto?: HTMLElement | null;
      };
  // See FileViewer: set when the surface is already drawn around this.
  className?: string;
  /**
   * Whether a blank page this panel opened puts the caret in the address bar.
   * Off for a panel inside a surface with a caret of its own to keep, such as
   * a draft's words: a bar that takes the caret also reads as being edited,
   * which holds the address the page arrives at out of it.
   */
  focusAddress?: boolean;
  /** Drawn inside an overlay (Quick Look), whose own cover leaves this page the one Cmd+F reaches. */
  insideOverlay?: boolean;
  /**
   * The window layer the guest is shown on; see showOverSlot. A panel drawn
   * inside a floating surface names a layer above that surface, and while
   * its page is still blank keeps the guest parked rather than showing the
   * guest's own black default over the surface.
   */
  layer?: number;
  /** The width an agent's page lays out at while the slot is narrower, zoomed out to fit (see showOverSlot). */
  layoutWidth?: number;
  /** Opens the page's text for editing, when the page is a file; the menu offers it. */
  onEditSource?: () => void;
  /** Changes whenever the panel moves without resizing, so the guest is placed again; see useBrowserSlot. */
  relayoutKey?: string;
  /**
   * Where the page goes when its guest comes up blank and its session
   * recorded no page of its own: the address a window tab remembers its page
   * at, which brings the page back after a launch or a reap.
   */
  restoreUrl?: string | undefined;
  /** The tab it is the page of. */
  tabId: string;
  /** The guest it draws, the page the tab shows now. */
  targetId: BrowserTargetId;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isVisible = useIsTaskPageVisible();
  // A window waiting beneath a tab's drag shows what it was given only once
  // it is a window of its own, so it neither opens a page nor keeps one awake.
  const isBeneath = useAtomValue(tabCarryViewAtom).kind === "beneath";
  const [draftUrl, setDraftUrl] = useState("");
  const [zoomFactor, setZoomFactor] = useState(1);
  // The zoom is the agent's: an agent's page zoomed out to lay out at a
  // width its side is too narrow for, until the person zooms it themselves.
  const [agentZoomed, setAgentZoomed] = useState(false);
  // The page zooms itself (Chromium's PDF viewer, fitting the document), so
  // its zoom is no page zoom; true until main says, so it never flashes.
  const [zoomsItself, setZoomsItself] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  // null = the panel's natural size ("Actual size"). Applied via CDP device
  // emulation with a scale computed from the panel's live bounds (see
  // device-emulation.ts) rather than resizing the webview element, which
  // doesn't reliably re-layout an already-loaded guest.
  // Kept by the page, so its file's menu can set it too.
  const emulatedDevice = useAtomValue(emulatedDevicesAtom)[targetId];
  // Set when a main-frame navigation fails (bad host, no network, ...). The
  // guest is parked and we show a light error state over the slot instead of its
  // blank error page. Cleared when a new load starts or succeeds.
  //
  // Stamped with the guest it happened on, and read back only for that one:
  // `targetId` changes in place when the selected session changes, with no
  // remount, so a bare error would survive into the next session's guest and
  // both park it behind a notice and name the previous session's URL. Filtered
  // on read rather than cleared in an effect, so it costs no extra render and
  // no failed page is briefly shown as fine.
  //
  // A failure on the computer rather than the web carries what is at the
  // path (`located`), learned after the fact, so the notice can say there is
  // nothing there and offer the closest folder that opens. `typed` marks one
  // the address field asked for, which never reached the guest at all.
  // `certificate` is a refused certificate's error, which gets the warning a
  // browser shows in place of the page.
  const [failure, setFailure] = useState<null | {
    certificate?: string;
    /** What failed, for the notice's words; absent for a typed path. */
    load?: FailedLoad;
    located?: LocatedPath;
    targetId: BrowserTargetId;
    typed?: TypedPath;
    url: string;
  }>(null);
  const loadError = failure?.targetId === targetId ? failure : null;
  // While the user is editing the URL, agent-driven navigations must not
  // overwrite what they're typing.
  const editingUrlRef = useRef(false);
  // Mirror the guest's URL + nav availability into the controls (it navigates
  // from agent CDP commands too, not just user input).
  const nav = useGuestNavigation(active ? targetId : null, {
    onNavigate: (url) => {
      if (!editingUrlRef.current) {
        setDraftUrl(url === "about:blank" ? "" : url);
      }
    },
  });
  // A real page is not yet loaded (about:blank, or nothing read yet). A newly
  // selected target has no URL read for it until its guest syncs, and that
  // brief handoff counts as blank too, so the guest's black default never
  // flashes through before we learn its URL.
  const blankPage = !nav.url || nav.url === "about:blank";
  const localPath = hostPathOfFileUrl(nav.url ?? undefined);
  // A site asking for a username and password, drawn over the page while
  // its request waits.
  const signIn = useGuestSignIn(active ? targetId : null);
  // A site asking which certificate identifies the person, and a page asking
  // which screen or window to share, each drawn over the page the same way.
  const certificateRequest = useGuestCertificateRequest(
    active ? targetId : null,
  );
  const screenShare = useGuestScreenShare(active ? targetId : null);
  const asking =
    signIn !== null || certificateRequest !== null || screenShare !== null;
  // The page's own alert, confirm, prompt or leave question, over the page.
  const pageDialog = useGuestPageDialog(active ? targetId : null);
  // The page stopped answering the person, shown only while its tab is.
  const pageHang = useGuestPageHang(active && isVisible ? targetId : null);
  // A page that keeps using a lot of CPU gets a bar as its tab is opened,
  // which stays until the person leaves the tab, whether or not the page
  // calms down meanwhile. A page that turns busy while it is in view gets
  // only the mark on its tab.
  const isBusy = useBusyPages().includes(targetId);
  const [busyBarSeen, setBusyBarSeen] = useState({
    isVisible: false,
    targetId,
  });
  const [busyBar, setBusyBar] = useState<BrowserTargetId | null>(null);
  if (
    busyBarSeen.isVisible !== isVisible ||
    busyBarSeen.targetId !== targetId
  ) {
    setBusyBarSeen({ isVisible, targetId });
    setBusyBar(isVisible && isBusy ? targetId : null);
  }
  const shell = useContext(ShellContext);

  // A page under an overlay stays in view, since the dim layer stacks over it,
  // but stops being the Cmd+F target: the overlay's own host claims the single
  // find-opener slot, clears it on unmount, and this panel has to re-register.
  const covered = useIsGuestCovered({ insideOverlay });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const find = useBrowserFind({
    active,
    covered,
    isVisible,
    surfaceRef,
    targetId,
  });
  const pageCover = pageCoverOf({
    dialog: pageDialog !== null,
    hang: pageHang,
    isAsking: asking,
    loadError: loadError !== null,
  });
  const slotRef = useBrowserSlot({
    active,
    emulatedDeviceHeight: emulatedDevice?.height,
    emulatedDeviceWidth: emulatedDevice?.width,
    // A guest is drawn on the body above the window (`browser-pool.ts`), so
    // nothing this panel puts over its slot shows while it is up, whatever
    // its z-index: it stays parked while a sheet is over it, and, raised
    // above its floating host, until a blank page loads. A page dialog and
    // the question over a page that stopped answering portal onto the body
    // a layer above the page (`OverPage`), so the page stays in view under
    // them, except in a floating host, which draws them in place.
    hasLoadError: isParkedUnder(pageCover, {
      blankPage,
      isFloating: layer !== undefined,
    }),
    isVisible,
    layer,
    layoutWidth,
    relayoutKey,
    targetId,
  });

  const openExternalLink = useMutation(
    rpcClient.utils.openExternalLink.mutationOptions(),
  );
  const savePage = useMutation(rpcClient.browser.page.saveAs.mutationOptions());
  const sharePage = useMutation(rpcClient.browser.page.share.mutationOptions());
  const { mutate: openBrowser, status: openStatus } = useMutation({
    ...rpcClient.browser.open.mutationOptions(),
    // Said ahead of the open, so the page is heard from its first sound.
    onMutate: ({ targetId: opened }) => {
      const reason = heardAgainFor();
      if (reason) {
        void safe(
          rpcClient.browser.hearPageOnReturn.call({
            reason,
            targetId: opened,
          }),
        );
      }
    },
  });

  // The target whose page crashed again each time it was opened, so the
  // panel stopped opening it and says so; stamped like `failure`.
  const [crashed, setCrashed] = useState<BrowserTargetId | null>(null);
  // A tab sent on to another address (a file's page beside a folder being
  // walked) is opened there afresh rather than shown as still crashed.
  const [crashedUrl, setCrashedUrl] = useState(restoreUrl);
  if (crashedUrl !== restoreUrl) {
    setCrashedUrl(restoreUrl);
    setCrashed(null);
  }
  // The guest comes up at the address the tab remembers, which a guest that
  // was discarded or crashed no longer has.
  const openHere = () => {
    setCrashed(null);
    openBrowser({
      take: "parked",
      targetId,
      ...(restoreUrl && restoreUrl !== "about:blank" ? { restoreUrl } : {}),
    });
  };
  // A page is in one window at a time, the one that showed it last. While
  // another window is showing this one it stays there, until the person asks
  // for it here or that window stops showing it.
  const elsewhere = useQuery(
    rpcClient.browser.live.targetsElsewhere.experimental_liveOptions(),
  ).data;
  const standing = elsewhere?.find((each) => each.targetId === targetId);
  const isShownElsewhere = standing?.isInUse ?? false;
  const canTake = standing?.canTake ?? true;
  const showHere = () => {
    openBrowser({ take: "always", targetId });
  };
  // A page on screen with no guest gets one, and only a page on screen does,
  // so a guest discarded out of sight stays gone until its page is shown
  // again. A guest can only go while its page is drawn by crashing, and one
  // that crashes again each time it opens would open forever, so after
  // `AUTO_OPENS` opens inside `AUTO_OPEN_WINDOW_MS` the panel stops and shows
  // the crash. Leaving the screen forgets the opens.
  const autoOpensRef = useRef(new Map<BrowserTargetId, number[]>());
  // The address is only where a blank guest goes.
  const autoOpen = useEffectEvent(() => {
    openHere();
  });
  useEffect(() => {
    const opens = autoOpensRef.current;
    if (!isVisible) {
      opens.delete(targetId);
      return;
    }
    if (active || isShownElsewhere || !canTake || isBeneath) {
      return;
    }
    const at = performance.now();
    const recent = (opens.get(targetId) ?? []).filter(
      (openedAt) => at - openedAt < AUTO_OPEN_WINDOW_MS,
    );
    if (recent.length >= AUTO_OPENS) {
      setCrashed(targetId);
      return;
    }
    opens.set(targetId, [...recent, at]);
    autoOpen();
  }, [
    active,
    canTake,
    isBeneath,
    isShownElsewhere,
    isVisible,
    openBrowser,
    targetId,
  ]);

  // Track main-frame load failures so we can show a light error state.
  const guest = useGuest(active ? targetId : null);
  useEffect(() => {
    if (!guest) {
      return;
    }
    // Clear only a failure stamped with this listener's own guest. These
    // listeners outlive `targetId` changing in place by the frame between the
    // render and the effect teardown, and a bare clear arriving from the
    // previous guest in that window would drop the current guest's error
    // notice and unpark it over the slot. The draft URL these handlers write
    // needs no such guard: the re-run's own read of the new guest follows the
    // teardown.
    const clearFailure = () => {
      setFailure((current) =>
        current?.targetId === targetId ? null : current,
      );
    };
    const onFailLoad = (detail: GuestEventMap["did-fail-load"]) => {
      // Ignore sub-frame failures and user-aborted navigations (ERR_ABORTED),
      // which fire routinely when a new navigation supersedes an in-flight one.
      if (!detail.isMainFrame || detail.errorCode === -3) {
        return;
      }
      setFailure({
        ...(isCertificateError(detail.errorCode)
          ? { certificate: detail.errorDescription }
          : {}),
        load: {
          errorCode: detail.errorCode,
          errorDescription: detail.errorDescription,
          url: detail.validatedURL,
        },
        targetId,
        url: detail.validatedURL,
      });
      const filePath = detail.validatedURL.startsWith("file:")
        ? typedPathHere(detail.validatedURL)
        : undefined;
      if (filePath) {
        void locateTypedPath(filePath).then((located) => {
          setFailure((current) =>
            current?.targetId === targetId &&
            current.url === detail.validatedURL
              ? { ...current, located }
              : current,
          );
        });
      }
      if (!editingUrlRef.current && detail.validatedURL) {
        setDraftUrl(detail.validatedURL);
      }
      // macOS lets the page through only once the app itself is allowed on
      // the local network, so main asks for that and the page loads again
      // when it is.
      const load = {
        errorCode: detail.errorCode,
        errorDescription: detail.errorDescription,
        url: detail.validatedURL,
      };
      if (isMacOS() && mayBeLocalNetworkRefusal(load)) {
        void safe(
          rpcClient.browser.askLocalNetworkAccess.call({ url: load.url }),
        ).then(({ data }) => {
          if (data?.reached && guest.url() === load.url) {
            void guest.load(load.url).catch(() => {
              // Surfaced by the did-fail-load listener.
            });
          }
        });
      }
    };
    // A page committed from a 4xx or 5xx response with nothing in it gets
    // the notice too, where Chrome shows its own "HTTP ERROR" page. Read
    // once the page has stopped loading, and dropped when the guest has
    // moved on since.
    let httpError: null | { status: number; url: string } = null;
    const noteResponse = (detail: GuestEventMap["did-navigate"]) => {
      httpError =
        detail.httpResponseCode >= 400
          ? { status: detail.httpResponseCode, url: detail.url }
          : null;
    };
    const checkEmptyResponse = () => {
      const response = httpError;
      httpError = null;
      if (!response || guest.url() !== response.url) {
        return;
      }
      void guest.run(READ_RESPONSE_DOCUMENT).then((doc) => {
        if (
          isResponseDocument(doc) &&
          isEmptyResponseDocument(doc) &&
          guest.url() === response.url
        ) {
          setFailure({
            load: { httpStatus: response.status, url: response.url },
            targetId,
            url: response.url,
          });
        }
      });
    };
    // The zoom is the guest's, and moves without the panel: a chord pressed
    // in the page, or a site the guest's zoom was already set for.
    const readZoom = () => {
      const agentZoom = agentZoomOf(targetId);
      setZoomFactor(agentZoom ?? guest.zoom());
      setAgentZoomed(agentZoom !== undefined);
      void safe(rpcClient.browser.zoomsItself.call({ targetId })).then(
        ({ data }) => {
          setZoomsItself(data ?? false);
        },
      );
    };
    readZoom();
    const stops = [
      guest.on("did-navigate", readZoom),
      guest.on("zoom-set", readZoom),
      guest.on("did-navigate", clearFailure),
      guest.on("did-navigate-in-page", clearFailure),
      // The notice stays up through a reload until the next page commits or
      // fails, as Chrome's error page does: dropping it when loading starts
      // unparks the guest over the blank error document Chromium left behind,
      // which paints white, and a load that fails again flashes it.
      guest.on("did-fail-load", onFailLoad),
      guest.on("did-navigate", noteResponse),
      guest.on("did-stop-loading", checkEmptyResponse),
    ];
    // A guest's first load can end before these listeners are on, a refused
    // connection within a few milliseconds of it starting, so how the last
    // one ended is read once, for the page the guest still shows.
    void safe(rpcClient.browser.lastLoad.call({ targetId })).then(
      ({ data: last }) => {
        if (!last || guest.url() !== last.url || guest.isLoading()) {
          return;
        }
        if (last.errorCode !== undefined) {
          onFailLoad({
            errorCode: last.errorCode,
            errorDescription: last.errorDescription,
            isMainFrame: true,
            validatedURL: last.url,
          });
        } else {
          noteResponse({
            httpResponseCode: last.httpResponseCode,
            url: last.url,
          });
          checkEmptyResponse();
        }
      },
    );
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [guest, targetId]);

  // Focus the URL bar on a blank page ONLY when this panel opened the browser
  // (autoOpensRef), i.e. a user-initiated open, so they can type immediately.
  // For an agent-initiated open we must not steal focus: a focused bar reads as
  // "user editing" and would block the agent's navigation from syncing into it.
  useEffect(() => {
    if (!active || !focusAddress || !autoOpensRef.current.has(targetId)) {
      return;
    }
    const url = getGuest(targetId)?.url();
    const activeElement = document.activeElement;
    // isContentEditable also covers contenteditable="" / "plaintext-only",
    // which an attribute selector would miss.
    const hostInputFocused =
      activeElement instanceof HTMLElement &&
      (activeElement.isContentEditable ||
        activeElement.matches("input, textarea, select"));
    if ((!url || url === "about:blank") && !hostInputFocused) {
      inputRef.current?.focus();
    }
  }, [active, focusAddress, targetId]);

  useCloseOnWindowBlur(menuOpen, () => {
    setMenuOpen(false);
  });
  useCloseOnWindowBlur(zoomOpen, () => {
    setZoomOpen(false);
  });

  const guestNow = () => getGuest(targetId);
  const reloadOrStop = useReloadOrStop({
    isLoading: nav.isLoading,
    onReload: () => guestNow()?.reload(),
    onStop: () => guestNow()?.stop(),
  });

  // loadURL rejects on a failed navigation (bad host, offline, ...); the
  // did-fail-load listener already surfaces the error, so swallow the rejection
  // to avoid an unhandled promise error.
  const navigateTo = (url: string) => {
    void guestNow()
      ?.load(url)
      .catch(() => {
        // Surfaced by the did-fail-load listener; nothing to do here.
      });
  };

  /**
   * A path typed into the bar, which the page has no business showing: a
   * file opens in the window's own view of it, a folder or a place the system
   * would not let the app read in Files, and a path with nothing at it says
   * so here, over the page the person was on.
   */
  const openInFiles = useOpenInFiles();
  const openTypedPath = async (typedPath: TypedPath) => {
    const located = await locateTypedPath(typedPath);
    if (located.kind === "file" && windowContext) {
      windowContext.openScreen(
        fileHref(located.path, { place: typedPath.place }),
        {
          from: { kind: "app" },
        },
      );
    } else if (located.kind !== "failed" && located.kind !== "missing") {
      openInFiles(located.path, {
        kind: located.kind === "file" ? "file" : "folder",
      });
    } else {
      setFailure({
        located,
        targetId,
        typed: typedPath,
        url: typedPath.typed,
      });
    }
  };

  const applyZoom = (factor: number) => {
    const current = guestNow();
    if (!current) {
      return;
    }
    current.setZoom(factor);
    setZoomFactor(factor);
  };
  const stepZoom = (direction: "in" | "out") => {
    applyZoom(
      steppedZoom({
        direction,
        factor: zoomFactor,
        max: BROWSER_ZOOM_MAX,
        min: BROWSER_ZOOM_MIN,
      }),
    );
  };

  const currentUrl = () => {
    const url = guestNow()?.url();
    return url && url !== "about:blank" ? url : undefined;
  };

  // A real page is loaded (not about:blank). Zoom, copy, and open-external all
  // act on the current page, so they're only meaningful once one exists; zoom in
  // particular is per-page and doesn't carry to the next navigation.
  const pageUrl = active && nav.url && !blankPage ? nav.url : undefined;
  const openInTarget = openInAppTargetOfUrl(pageUrl);

  // Bookmarks are the window's, shown on its browser's starting view; a
  // task's own browser has no such view to keep them on.
  const windowContext = useContext(WindowContext);
  const inWindow = windowContext !== null;
  // A page of a chat's or a draft's opens again in a browser tab of the
  // window's own, as a copy at its address; the chat keeps its page. A
  // browser tab has Duplicate Tab in the bar for the same.
  const thisTab = useAtomValue(useTabsAtom()).tabs.find(
    (tab) => tab.id === tabId,
  );
  const group = thisTab?.group;
  const returning = useReturningPage({
    guestUrl: blankPage ? null : nav.url,
    hasNotice:
      pageCover !== undefined ||
      isShownElsewhere ||
      openStatus === "error" ||
      crashed === targetId,
    isUp: isVisible && !isBeneath,
    tab: thisTab,
    targetId,
  });
  const openInBrowserTab =
    windowContext && group !== undefined
      ? (url: string) => {
          windowContext.openPage(url, { gesture: "newTab" });
        }
      : undefined;

  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-xl bg-card shadow-sm",
        className,
      )}
      data-find-surface
      ref={surfaceRef}
    >
      {isVisible && active && !isBeneath ? (
        <PageLease targetId={targetId} />
      ) : null}
      {(() => {
        // The page's menu, the same in either shape of the bar.
        const menu = (
          <BrowserPageMenu
            {...(inWindow
              ? {
                  bookmark: { canBookmark: Boolean(pageUrl) },
                }
              : {})}
            editSource={onEditSource}
            onOpenChange={(open) => {
              // Not ready yet: the last known zoom stands.
              const current = open ? guestNow() : null;
              if (current) {
                setZoomFactor(current.zoom());
              }
              setMenuOpen(open);
            }}
            onOpenHistory={navigateTo}
            open={menuOpen}
            openInBrowserTab={
              openInBrowserTab &&
              (() => {
                const url = currentUrl();
                if (url) {
                  openInBrowserTab(url);
                }
              })
            }
            page={
              pageUrl
                ? {
                    copyUrl: () => {
                      const url = currentUrl();
                      if (url) {
                        void navigator.clipboard.writeText(url);
                      }
                    },
                    devTools: () => {
                      guestNow()?.openDevTools();
                    },
                    find: () => {
                      find.openFind();
                    },
                    hardReload: () => {
                      guestNow()?.reload({ ignoreCache: true });
                    },
                    openIn: openInTarget,
                    print: () => {
                      guestNow()?.print();
                    },
                    save: () => {
                      const current = guestNow();
                      if (current) {
                        savePage.mutate({
                          webContentsId: current.webContentsId,
                        });
                      }
                    },
                    share: () => {
                      const url = currentUrl();
                      if (url) {
                        sharePage.mutate({ url });
                      }
                    },
                    targetId,
                  }
                : undefined
            }
            zoom={
              pageUrl && (
                <PageZoomStepper onZoom={applyZoom} zoom={zoomFactor} />
              )
            }
          />
        );
        // The page's controls and the menu, which the row above can carry as
        // they are, and reload, which it keeps beside its arrows; the
        // address, the extensions' buttons and the way out to the app that
        // opens the page are drawn there by the row itself.
        const controls = (
          <>
            <BrowserDownloadsButton
              surfaceRef={surfaceRef}
              targetId={targetId}
            />
            {menu}
          </>
        );
        // The zoom, said in the address field only while the page is not at
        // its own size, the one setting people forget they changed, and not
        // for a page that zooms itself, as Chrome shows none for a PDF. A press
        // on it is the zoom's stepper, the same one the menu holds.
        // A zoom the agent's side set wears the agent's color and says why on
        // hover, so it reads apart from one the person set and forgot.
        const isZoomed = Math.abs(zoomFactor - 1) > 0.001 && !zoomsItself;
        const agentZoomText =
          zoomFactor < 1
            ? "Instrument zoomed out to work faster on the desktop site."
            : "Instrument zoomed in to work faster on the mobile site.";
        const zoomTrigger = (
          <DropdownMenuTrigger
            aria-label={agentZoomed ? agentZoomText : "Zoom"}
            // The address field leaves room for it (`data-field-zoom`).
            data-field-zoom=""
            className={cn(
              "flex h-5 shrink-0 items-center rounded-full px-1.5 font-medium tabular-nums",
              agentZoomed
                ? "bg-brand-500/12 text-brand-text hover:bg-brand-500/18 data-[state=open]:bg-brand-500/18"
                : "bg-foreground/8 text-foreground/70 hover:bg-foreground/12 hover:text-foreground data-[state=open]:bg-foreground/12",
            )}
          >
            {Math.round(zoomFactor * 100)}%
          </DropdownMenuTrigger>
        );
        const fieldZoom = isZoomed && (
          <DropdownMenu
            modal={false}
            onOpenChange={setZoomOpen}
            open={zoomOpen}
          >
            {agentZoomed ? (
              // Not hoverable, so it closes when the pointer goes into the page
              // below (`ToolbarTooltip`).
              <Tooltip delayDuration={300}>
                <TooltipTrigger asChild>{zoomTrigger}</TooltipTrigger>
                <TooltipContent
                  className="flex items-center gap-2"
                  side="bottom"
                >
                  {agentZoomText}
                  <ShortcutKeys
                    accelerator={WINDOW_MENU_SHORTCUTS.actualSize.accelerator}
                  />
                </TooltipContent>
              </Tooltip>
            ) : (
              zoomTrigger
            )}
            <DropdownMenuContent
              align="end"
              className="flex items-center gap-1.5 p-1.5"
            >
              <ZoomStepperControl
                canZoomIn={zoomFactor < BROWSER_ZOOM_MAX}
                canZoomOut={zoomFactor > BROWSER_ZOOM_MIN}
                onZoomIn={() => {
                  stepZoom("in");
                }}
                onZoomOut={() => {
                  stepZoom("out");
                }}
                readout={
                  <ZoomLevelMenu
                    size="sm"
                    max={BROWSER_ZOOM_MAX}
                    min={BROWSER_ZOOM_MIN}
                    nested
                    onSelect={applyZoom}
                    zoom={zoomFactor}
                  />
                }
                size="sm"
              />
              <Button
                onClick={() => {
                  applyZoom(1);
                }}
                size="sm"
                variant="ghost"
              >
                Reset
              </Button>
            </DropdownMenuContent>
          </DropdownMenu>
        );
        const rowReload = (
          <TabRowControl
            chord={reloadOrStop.isStop ? undefined : "reloadPage"}
            disabled={!active}
            icon={reloadOrStop.icon}
            label={reloadOrStop.isStop ? "Stop" : "Reload"}
            onClick={reloadOrStop.press}
          />
        );
        const bar = (
          <>
            <ToolbarTooltip
              {...(reloadOrStop.isStop
                ? { label: "Stop" }
                : { chord: "reloadPage" })}
            >
              <Button
                disabled={!active}
                onClick={reloadOrStop.press}
                size="icon-sm"
                variant="ghost"
              >
                {reloadOrStop.icon}
              </Button>
            </ToolbarTooltip>
            <form
              className="min-w-0 flex-1"
              onSubmit={(event) => {
                event.preventDefault();
                const typedPath = typedPathHere(draftUrl);
                if (typedPath) {
                  void openTypedPath(typedPath);
                  leaveField(inputRef.current);
                  return;
                }
                const target = resolveUrlOrSearch(draftUrl);
                if (target) {
                  navigateTo(target);
                  // Blur so the "editing" guard releases and the resolved final URL
                  // (after normalization/redirects) syncs back into the bar once the
                  // navigation commits, instead of leaving what the user typed.
                  leaveField(inputRef.current);
                }
              }}
            >
              <InputGroup className="h-8 rounded-lg border border-input from-transparent to-transparent shadow-none dark:bg-transparent">
                <InputGroupInput
                  className="h-full bg-none text-ellipsis dark:border-0"
                  disabled={!active}
                  onBlur={() => {
                    editingUrlRef.current = false;
                  }}
                  onChange={(event) => {
                    setDraftUrl(event.target.value);
                  }}
                  onFocus={() => {
                    editingUrlRef.current = true;
                  }}
                  placeholder="Enter a URL or search"
                  ref={inputRef}
                  spellCheck={false}
                  value={draftUrl}
                />
                <LoadProgress stage={nav.loadStage} />
                <InputGroupAddon align="inline-end" className="empty:hidden">
                  <PageCaptureMark targetId={targetId} />
                  <PageLocationMark targetId={targetId} />
                  <PageSoundButton
                    className="size-6"
                    iconClassName="size-4"
                    targetId={targetId}
                  />
                </InputGroupAddon>
                <InputGroupAddon
                  align="inline-end"
                  className="hidden group-focus-within/input-group:flex group-hover/input-group:flex"
                >
                  <ToolbarTooltip label="Open in external browser">
                    <InputGroupButton
                      disabled={!pageUrl}
                      onClick={() => {
                        if (pageUrl) {
                          openExternalLink.mutate({ url: pageUrl });
                        }
                      }}
                      size="icon-xs"
                    >
                      <ArrowSquareOutIcon />
                    </InputGroupButton>
                  </ToolbarTooltip>
                </InputGroupAddon>
              </InputGroup>
            </form>
            <BrowserExtensionButtons targetId={targetId} />
            <BrowserDownloadsButton
              surfaceRef={surfaceRef}
              targetId={targetId}
            />
            {menu}
          </>
        );
        if (typeof chrome === "object") {
          return (
            <>
              {chrome.reloadInto && createPortal(rowReload, chrome.reloadInto)}
              {chrome.into && createPortal(controls, chrome.into)}
              {chrome.fieldInto &&
                createPortal(
                  <>
                    <PageCaptureMark targetId={targetId} />
                    <PageLocationMark targetId={targetId} />
                    <PageSoundButton
                      className="size-6"
                      iconClassName="size-4"
                      targetId={targetId}
                    />
                    {fieldZoom}
                    <LoadProgress stage={nav.loadStage} />
                  </>,
                  chrome.fieldInto,
                )}
            </>
          );
        }
        return chrome ? (
          <div className="flex items-center gap-1 border-b p-1.5">
            <ToolbarTooltip chord="back">
              <Button
                disabled={!active || !nav.canGoBack}
                onClick={() => {
                  stepPage(targetId, "back");
                }}
                size="icon-sm"
                variant="ghost"
              >
                <ArrowLeftIcon className="size-4" />
              </Button>
            </ToolbarTooltip>
            <ToolbarTooltip chord="forward">
              <Button
                disabled={!active || !nav.canGoForward}
                onClick={() => {
                  stepPage(targetId, "forward");
                }}
                size="icon-sm"
                variant="ghost"
              >
                <ArrowRightIcon className="size-4" />
              </Button>
            </ToolbarTooltip>
            {bar}
          </div>
        ) : null;
      })()}
      {active && busyBar === targetId && (
        <BusyPageBar
          onClose={
            shell && thisTab?.kind === "page"
              ? () => {
                  shell.requestClose(tabId);
                }
              : undefined
          }
          onDismiss={() => {
            setBusyBar(null);
          }}
          onReload={() => {
            guestNow()?.reload();
          }}
          targetId={targetId}
          url={nav.url}
        />
      )}
      {active ? (
        <div
          className="relative flex-1"
          ref={slotRef}
          {...{ [FOLLOWS_SLIDE]: "start", [WIDEST_THROUGH_SLIDE]: "" }}
        >
          <BrowserFindCard
            closeFind={find.closeFind}
            findInputRef={find.findInputRef}
            // The card is portalled to the window, so a panel kept mounted
            // behind another tab or group would float it over that one.
            findOpen={find.findOpen && isVisible}
            findQuery={find.findQuery}
            findResult={find.findResult}
            runFind={find.runFind}
            setFindQuery={find.setFindQuery}
          />
          {blankPage && !loadError && !asking && !returning && (
            <div
              aria-hidden
              // oxlint-disable-next-line studio/float-outside-tab -- covers the slot only while no page shows over it: the pool keeps a guest's first blank document out of sight (`blankStart`), and a floating host parks a blank page (`hasLoadError`); the z-index orders it over the slot's other children
              className="pointer-events-none absolute inset-0 z-10 bg-card"
            />
          )}
          {returning && (
            <ReturningPagePicture {...returning} targetId={targetId} />
          )}
          {pageDialog && (
            <PageDialogOver
              dialog={pageDialog}
              inFloatingHost={layer !== undefined}
              isVisible={isVisible}
              key={pageDialog.id}
            />
          )}
          {pageHang && !pageDialog && (
            <PageHangDialog
              inFloatingHost={layer !== undefined}
              isVisible={isVisible}
              pageUrl={nav.url}
              targetId={targetId}
            />
          )}
          {!blankPage && !loadError && !asking && (
            <LinkAddressBubble pageUrl={nav.url} targetId={targetId} />
          )}
          {localPath !== undefined && (
            <PageComment path={localPath} targetId={targetId} />
          )}
          {signIn ? (
            <SignInSheet key={signIn.id} signIn={signIn} />
          ) : certificateRequest ? (
            <CertificatePickerSheet
              key={certificateRequest.id}
              request={certificateRequest}
            />
          ) : screenShare ? (
            <ScreenShareSheet key={screenShare.id} share={screenShare} />
          ) : loadError?.certificate ? (
            <CertificateErrorNotice
              error={loadError.certificate}
              onGoBack={() => {
                if (nav.canGoBack) {
                  stepPage(targetId, "back");
                } else {
                  navigateTo("about:blank");
                }
              }}
              targetId={targetId}
              url={loadError.url}
            />
          ) : (
            loadError && (
              <LoadErrorNotice
                failure={loadError}
                targetId={targetId}
                onRetry={() => {
                  if (loadError.typed) {
                    void openTypedPath(loadError.typed);
                  } else if (
                    loadError.load &&
                    "errorCode" in loadError.load &&
                    loadError.load.errorCode === -400
                  ) {
                    // A page a form made (ERR_CACHE_MISS) loads only by
                    // sending the form again, which Reload asks about.
                    guestNow()?.reload();
                  } else {
                    navigateTo(loadError.url);
                  }
                }}
                onOpenNearest={(nearest) => {
                  openInFiles(nearest, { kind: "folder" });
                }}
                onSearch={(words) => {
                  navigateTo(webSearchUrl(words));
                }}
              />
            )
          )}
        </div>
      ) : (
        <div className="relative flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
          {isShownElsewhere ? (
            <>
              <span>This page is open in another window.</span>
              <Button onClick={showHere} size="sm" variant="outline">
                Show Here
              </Button>
            </>
          ) : openStatus === "error" ? (
            <>
              <span>Couldn’t open the browser.</span>
              <Button onClick={openHere} size="sm" variant="outline">
                Try again
              </Button>
            </>
          ) : crashed === targetId ? (
            <CrashedPageNotice onReload={openHere} url={restoreUrl} />
          ) : (
            // Most pages open well inside a beat, and a line flashed up and
            // away for them reads as a flicker rather than as progress.
            <Delayed ms={800}>
              <Spinner className="size-5" delay={0} />
              <span>Opening browser…</span>
            </Delayed>
          )}
          {returning && (
            <ReturningPagePicture {...returning} targetId={targetId} />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Tells the browser this page is drawn, for as long as it is mounted: a page
 * nobody draws starts its clock, and its guest is discarded when the clock
 * runs out. Mounted only while this window has the page's guest and shows
 * it, since unmounting is what ends the subscription and with it the hold: a
 * window saying the page is open in another draws nothing of it.
 */
function PageLease({ targetId }: { targetId: BrowserTargetId }) {
  useQuery(
    rpcClient.browser.live.presence.experimental_liveOptions({
      input: { targetId },
    }),
  );
  return null;
}

/** What the panel says over a page that crashed each time it was opened, the way a browser says it over a crashed tab. */
function CrashedPageNotice({
  onReload,
  url,
}: {
  onReload: () => void;
  /** Where the page was, which names its site. */
  url: string | undefined;
}) {
  const host =
    url === undefined ? undefined : URL.parse(url)?.host || undefined;
  return (
    <PageErrorLayout
      actions={[
        { children: "Reload", key: "reload", onClick: onReload },
        {
          children: "Send feedback",
          key: "feedback",
          onClick: () => {
            openReportDialog(
              feedbackReport({
                surface: "browser-crash",
                tag: "bug",
                writeup: {
                  text: `The page on ${host ?? "an address that isn’t a URL"} kept crashing.`,
                  title: "This page keeps crashing",
                },
              }),
            );
          },
        },
      ]}
      heading="This page keeps crashing"
      icon={WarningCircleIcon}
    >
      <p>Try reloading it, or come back later.</p>
    </PageErrorLayout>
  );
}

/**
 * The write-up feedback from a page that did not load goes with: the
 * notice's heading and error code, and the host alone, since the rest of an
 * address can carry a sign-in token.
 */
function loadErrorWriteup(
  url: string,
  copy: { code: string; heading: string } | null,
): FeedbackWriteup {
  const host = URL.parse(url)?.host || "an address that isn’t a URL";
  return {
    text: [
      `The page on ${host} didn’t load.`,
      ...(copy ? [copy.heading, copy.code] : []),
    ].join("\n"),
    title: copy?.heading ?? "This site can’t be reached",
  };
}

/**
 * What the panel says over a page that did not load. A page on the web says
 * it could not be reached; a path on the computer says what is there once
 * that is known: nothing, with the closest folder above it that opens, or a
 * place the system would not let the app read, opened in Files where that is
 * undone. A Mac address on the local network that could not be reached points
 * to the Local Network setting, which refuses it the same way.
 */
function LoadErrorNotice({
  failure,
  onOpenNearest,
  onRetry,
  onSearch,
  targetId,
}: {
  failure: {
    load?: FailedLoad;
    located?: LocatedPath;
    typed?: TypedPath;
    url: string;
  };
  /** The guest whose load failed, which main reloads while this shows. */
  targetId: BrowserTargetId;
  /** Opens the nearest folder above a missing path that is still there. */
  onOpenNearest: (nearest: string) => void;
  onRetry: () => void;
  onSearch: (words: string) => void;
}) {
  const { located, typed } = failure;
  const isVisible = useIsTaskPageVisible();
  // Main reloads a page that failed to load only while its notice is in view
  // (`failed-load-retry.ts`).
  useEffect(() => {
    if (!isVisible) {
      return;
    }
    rpcClient.browser.syncFailureShown
      .call({ shown: true, targetId })
      .catch(() => {
        // Left without automatic reloads, the page still has Reload.
      });
    return () => {
      rpcClient.browser.syncFailureShown
        .call({ shown: false, targetId })
        .catch(() => {
          // Main then goes on reloading a tab that isn't up, which no one
          // sees and ends when the tab loads or goes elsewhere.
        });
    };
  }, [isVisible, targetId]);
  const copy = failure.load ? failedLoadCopy(failure.load) : null;
  const { data: localNetworkAccess } = useQuery({
    ...rpcClient.mac.live.localNetwork.experimental_liveOptions(),
    enabled: isMacOS(),
  });
  // A refusal it can't be while the app is allowed on the local network.
  const localNetwork =
    isMacOS() &&
    localNetworkAccess !== "allowed" &&
    failure.load !== undefined &&
    mayBeLocalNetworkRefusal(failure.load);
  const missed =
    located?.kind === "missing" || located?.kind === "failed"
      ? located
      : undefined;
  const nearest = located?.kind === "missing" ? located.nearest : undefined;
  const actions: PageErrorAction[] = [];
  if (nearest !== undefined) {
    actions.push({
      children: `Open “${shownName(nearest)}”`,
      key: "nearest",
      onClick: () => {
        onOpenNearest(nearest);
      },
    });
  }
  if (located?.kind === "refused") {
    actions.push({
      children: showInFolderLabel(),
      key: "show",
      onClick: () => {
        void showInFolder(located.path, { kind: "folder" });
      },
    });
  }
  if (localNetwork) {
    actions.push({
      children: "Open Settings",
      key: "settings",
      onClick: () => {
        void rpcClient.features.openPrivacySettings
          .call({ pane: "LocalNetwork" })
          .catch((error: unknown) => {
            toast.error("Couldn’t open Settings", { cause: error });
          });
      },
    });
  }
  if (typed) {
    actions.push({
      children: "Search the web",
      key: "search",
      onClick: () => {
        onSearch(typed.typed);
      },
    });
  }
  actions.push({ children: "Reload", key: "reload", onClick: onRetry });
  if (!located) {
    actions.push({
      children: "Send feedback",
      key: "feedback",
      onClick: () => {
        openReportDialog(
          feedbackReport({
            surface: "browser-error",
            tag: "bug",
            writeup: loadErrorWriteup(failure.url, copy),
          }),
        );
      },
    });
  }
  return missed ? (
    <PageErrorLayout
      actions={actions}
      heading={missedPathNotice(missed, typed?.shown ?? missed.path)}
      icon={WarningCircleIcon}
    />
  ) : located?.kind === "refused" ? (
    <PageErrorLayout
      actions={actions}
      heading={`Can’t read “${typed?.shown ?? located.path}”`}
      icon={WarningCircleIcon}
    />
  ) : copy ? (
    <PageErrorLayout
      actions={actions}
      heading={copy.heading}
      icon={
        copy.code === "ERR_INTERNET_DISCONNECTED"
          ? WifiSlashIcon
          : WarningCircleIcon
      }
    >
      <p>
        {localNetwork
          ? localNetworkAccess === "denied"
            ? `${copy.summary} ${APP_NAME} is turned off in Privacy & Security › Local Network. Turn it on, then reload.`
            : `${copy.summary} If ${APP_NAME} is off in Privacy & Security › Local Network, turn it on, then reload.`
          : copy.summary}
      </p>
      <p className="font-mono text-xs">{copy.code}</p>
    </PageErrorLayout>
  ) : (
    <PageErrorLayout
      actions={actions}
      heading="This site can’t be reached"
      icon={WarningCircleIcon}
    >
      <p className="truncate">{failure.url}</p>
    </PageErrorLayout>
  );
}

/**
 * Whether the panel parks its page under what covers it (`pageCoverOf`):
 * every cover but a page dialog or a hang outside a floating host, and a
 * blank page in one (see the panel's `useBrowserSlot`).
 */
function isParkedUnder(
  cover: PageCover | undefined,
  { blankPage, isFloating }: { blankPage: boolean; isFloating: boolean },
): boolean {
  if (cover === "dialog" || cover === "hang") {
    return isFloating;
  }
  return cover !== undefined || (isFloating && blankPage);
}
