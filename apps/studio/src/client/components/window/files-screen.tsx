import { hostGroupOf } from "@/shared/kept-state";
import { type ChosenItem } from "@/shared/drafts";
import { type FileTab, finderBesideWidthAtom } from "@/client/atoms/window";
import { FileOpenContext } from "@/client/components/file-open-context";
import { FileViewer } from "@/client/components/file-viewer";
import { ResizeHandle } from "@/client/components/resize-handle";
import { type RailBounds } from "@/client/components/studio-sidebar-rail";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { toolbarClassName } from "@/client/components/ui/toggle";
import { useIsActiveTab, useTabId } from "@/client/hooks/use-active-tab";
import { noteFileOpened } from "@/client/hooks/use-recent-files";
import {
  useWatchedFileGone,
  useWatchedFileUrl,
} from "@/client/hooks/use-watched-file-url";
import {
  getComputerFileUrl,
  getComputerThumbnailUrl,
} from "@/client/lib/computer-file-url";
import { fileUrlOf } from "@/client/lib/file-url";
import { COMPUTER_FILE_REFUSAL_HEADER } from "@/shared/computer-file-refusal";
import { getFileType } from "@/client/lib/get-file-type";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { folderFoldByTab } from "./folder-fold";
import {
  pageHoldingKeyboard,
  takeKeyboardOnArrival,
} from "@/client/lib/page-keyboard";
import { setHomeFocus } from "@/client/lib/keyboard-home";
import { togglePlayerIn } from "@/client/lib/media-players";
import { cn } from "@/client/lib/utils";
import { useTheme } from "@/client/components/theme-provider";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import {
  browserTargetOf,
  type ComputerRefusal,
} from "@instrument-org/workspace/client";
import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useAtom } from "jotai";
import {
  AnimatePresence,
  motion,
  type MotionStyle,
  useIsPresent,
} from "motion/react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { omit } from "radashi";
import { answerForPage } from "@/client/lib/page-chords";
import {
  foldToWidth,
  hidePanel,
  KEPT_PANEL,
  showPanel,
  showsPanel,
  togglePanel,
} from "@/client/lib/panel-fold";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { toast } from "@/client/lib/toast";

import { newSiteGroup, pageHrefOf } from "./app-tabs";
import { AskTray } from "./ask-tray";
import {
  BESIDE_MOTION_CLASSNAME,
  ComputerPage,
  type FolderOnScreen,
  nearestFolderThere,
  NotFound,
  RECENTS_ROOT,
} from "./computer-page";
import { NotPermitted } from "./not-permitted";
import { asksOwnPlace, type OpenOptions, useWindow } from "./context";
import { reachablePath } from "./file-tabs";
import { ShownVersion } from "./file-versions";
import { useGroupTab } from "./group-tab";
import { type SettledStep } from "./files-step";
import { scrollOpenFileOnSpace } from "./scroll-open-file";
import { useFilesStep } from "./use-files-step";
import { useUnmarkedPage } from "./use-unmarked-page";
import { folderOf, relativeHostPath, segmentsOf } from "./host-path";
import {
  useHostedPage,
  useHostedPageNavigation,
  useKeepsHostedPage,
} from "./hosted-page";
import { LinkSurface } from "./link-surface";
import { PageEditMenuItem } from "./page-edit";
import { PageMenuItems } from "./page-menu-items";
import { pageEditTabsAtom, withPageEditToggled } from "./page-edit-state";
import { useFileInfo } from "./file-info";
import { useQuickLook } from "./quick-look";
import { useTabSurface } from "./tab-surface";
import { useInstantUntilFitted } from "./use-instant-until-fitted";
import { useWindowTabsChange } from "./window-tabs";

/** A viewer that is the whole of its tab: no card of its own inside the pane's. */
const FULL_BLEED = "h-full rounded-none shadow-none";
/**
 * How narrow and how wide the folder beside a file can be dragged, in CSS px,
 * where it opens and goes back to on a double-click at its edge, and how far
 * under its minimum a drag closes it rather than stopping there. No narrower
 * than its section of the row needs to name it beside its controls.
 */
const BESIDE_BOUNDS: RailBounds = {
  collapse: 150,
  initial: 300,
  max: 640,
  min: 260,
};
/**
 * The least room a file needs beside the folder, in CSS px. A tab with less
 * folds the folder away, and the folder's edge stops short of taking it.
 */
const FILE_ROOM = 420;
/** The least room a file has for its format's controls to share the view's row. */
const SHARED_ROW_ROOM = 400;
/** How long a held arrow rests on a file before it shows, as the chat list does. */
const HELD_SHOW_REST_MS = 150;

/** How long a file is up before it is one the person opened. */
const OPENED_AFTER_MS = 3000;
/**
 * How long a version stays under the next one opened over the file, past the
 * half second after which the next one shows its spinner over it anyway.
 */
const UNDER_MS = 1000;
/** How the file fades as it slides away, as long as the folder takes to widen. */
const BESIDE_EXIT_TRANSITION = {
  duration: 0.38,
  ease: [0.2, 0, 0, 1],
} as const;
/** The pile several picked make beside the folder, the way the columns draw one. */
const PILE_POSES = [
  { rotate: 9, x: 24, y: -12 },
  { rotate: -8, x: -20, y: -4 },
  { rotate: -1, x: 0, y: 4 },
];

/**
 * This Mac shows a folder or file in the current tab. Back returns to the
 * folder after opening a file; Space previews the selection in Quick Look.
 *
 * A file opened from the Finder slides in beside the folder, which narrows
 * to make room and stays as it was, so the files of a folder can be leafed
 * through with a click or an arrow, and a link between two documents
 * followed, without going back to the Finder. The same in a tab of the
 * window's own and one beside a chat. A file reached from anywhere else
 * takes the whole tab.
 *
 * A page's file (HTML) is what a browser is for. It is drawn as its page
 * inside the file's viewer, by a guest at its `file://` address that the
 * browser keeps as a tab in a group of the file tab's own, off every strip,
 * so it has the browser's own semantics for a local file. Asked for its
 * source, the tab keeps the file and shows its text.
 */
export function FilesScreen({
  step: routed,
}: {
  /**
   * The step the tab's address holds: the file it shows (the folder when
   * there is none), the folder and how it is laid out, what is selected and
   * searched for in it, and the folder the file was opened from, which it
   * shows beside.
   */
  step: SettledStep;
}) {
  // Where the tab stands is the address's alone; every change to it goes
  // through `go`.
  const { arrivals, go, step: here } = useFilesStep(routed);
  const {
    file,
    fromLink,
    page,
    path,
    place,
    query,
    root,
    select,
    tree,
    version,
    view,
  } = here;
  const source = here.source ?? false;
  const {
    openScreen,
    rowField,
    rowReload,
    rowTail,
    rowView,
    rowViewTools,
    takeFolderPress,
  } = useWindow();
  // Changes to the tabs only: nothing here is drawn from them, so a change
  // to them leaves the screen as it is.
  const changeTabs = useWindowTabsChange();
  // The window's tab this screen is in, when it is the tab's own route, and
  // whether that tab is the one up.
  const appTabId = useTabId();
  const isActiveTab = useIsActiveTab();
  const router = useRouter();
  // The tab of a chat's or a draft's group this screen is in, when it is
  // not one of the window's own.
  const groupTab = useGroupTab();
  // The tab this screen is in, of a group or the window's own.
  const tabId = groupTab?.id ?? appTabId;
  const leaveFile = () => {
    // The tab's own history; or, at its start, a group's tab closes and a
    // window tab goes to the folder the file is in.
    if (router.history.canGoBack()) {
      router.history.back();
    } else if (groupTab) {
      groupTab.close();
    } else if (file !== undefined) {
      router.history.push(folderHref(folderOf(file)));
    }
  };
  // The folders the window reaches, read from what opened it.
  const reach = useQuery(
    rpcClient.workspace.window.ensure.queryOptions({
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const [folder, setFolder] = useState<FolderOnScreen | null>(null);
  // A file opened from the Finder carries the folder the Finder stood in,
  // which it opens beside; the recents stand in no folder, so a file opened
  // there carries its own. The folder's own step stays in the address, so a
  // layout that narrows beside a file shows it there.
  const openFile = (tab: FileTab) => {
    go({
      file: tab.hostPath,
      select: selectOf(tab.hostPath),
      tree: folder?.hostPath ?? folderOf(tab.hostPath),
      type: "openFile",
    });
  };
  const quickLook = useQuickLook({ openFile });
  /**
   * Another file in this tab's place: the folder and the crumbs follow it.
   * `replace` for a file the hosted page itself went to, whose step is in the
   * page's own history and not a second time in the tab's. `place` is the
   * place in its page a link named.
   */
  const showFile = (
    hostPath: string,
    {
      place: inPage,
      replace = false,
    }: { place?: string; replace?: boolean } = {},
  ) => {
    go(
      replace
        ? { file: hostPath, select: selectOf(hostPath), type: "followFile" }
        : {
            file: hostPath,
            place:
              getFileType({ filename: hostPath }) === "html"
                ? inPage
                : undefined,
            select: selectOf(hostPath),
            type: "openFile",
          },
    );
  };
  // A file opened from the folder opens beside it: the folder narrows as the
  // file slides in from the right, and widens again as it slides away. The
  // folder stays mounted throughout, so what it had selected, open and
  // scrolled to is all still there either way.
  const isBesideLayout = file === undefined || tree !== undefined;
  const isFileOpen = isBesideLayout && file !== undefined;
  // Drawn again as its tab comes back up, the folder is as the person left
  // it beside the same file, fitted again to the width the tab comes up at.
  const [fold, setFold] = useState(() => {
    const kept = folderFoldByTab.get(tabId);
    return kept !== undefined && kept.file === file ? kept.fold : KEPT_PANEL;
  });
  const [besidePicked, setBesidePicked] = useState<ChosenItem[]>([]);
  // Where the folder puts Ask and its menu for several picked.
  const [pickedSlot, setPickedSlot] = useState<HTMLDivElement | null>(null);
  // From the file going until it has slid away.
  const [isClosing, setClosing] = useState(false);
  const [wasFileOpen, setWasFileOpen] = useState(isFileOpen);
  if (wasFileOpen !== isFileOpen) {
    setWasFileOpen(isFileOpen);
    setClosing(!isFileOpen);
    if (isFileOpen) {
      setBesidePicked([]);
    }
  }
  const [storedBesideWidth, setStoredBesideWidth] = useAtom(
    finderBesideWidthAtom,
  );
  // Followed by hand while its edge is dragged, and kept once let go.
  const [draggedWidth, setDraggedWidth] = useState<number | null>(null);
  const draggedWidthNow = useRef<number | null>(null);
  const [layout, setLayout] = useState<HTMLDivElement | null>(null);
  // In a narrow tab the folder keeps to its share, so the file is never
  // the narrower of the two.
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  // Space plays and pauses the video or sound on screen wherever the keyboard
  // is, the folder beside it above all, so the arrows and Space leaf through a
  // folder of them. Inside the player the key is the player's own, and it goes
  // no further than this screen, so a dialog over it keeps its own.
  useEffect(() => {
    if (!layout || !isActiveTab) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const { target } = event;
      if (
        event.key !== " " ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        !(target instanceof Node) ||
        !(target === document.body || layout.contains(target)) ||
        isTypingTarget(target) ||
        (target instanceof Element && target.closest("[data-preset]"))
      ) {
        return;
      }
      if (togglePlayerIn(layout)) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isActiveTab, layout]);
  // Whether the width was read from a frame laid out since the screen was
  // drawn. Until then a tab drawn as its group comes up stands in a split
  // still at the last group's widths.
  const [isLaidOut, setLaidOut] = useState(false);
  useLayoutEffect(() => {
    if (!layout) {
      return;
    }
    const measure = () => {
      // Layout px, the units the widths are kept in, whatever the zoom.
      setLayoutWidth(layout.offsetWidth);
    };
    measure();
    // Read in the animation callbacks of the first frame the screen is drawn
    // in and committed ahead of its paint, so a file is first seen with the
    // folder fitted to the width it is shown at. Not in that frame's observer
    // step: the commit flushes every update pending in the window, and a box
    // one of them begins observing there (a sidebar row, a tooltip) waits for
    // the next frame, which Chromium reports as a ResizeObserver loop.
    const frame = requestAnimationFrame(() => {
      flushSync(() => {
        measure();
        setLaidOut(true);
      });
    });
    const observer = new ResizeObserver(measure);
    observer.observe(layout);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [layout]);
  const besideWidthIn = (tabWidth: number) =>
    Math.min(
      draggedWidth ?? storedBesideWidth,
      Math.max(BESIDE_BOUNDS.min, Math.round(tabWidth / 2)),
    );
  const besideWidth = besideWidthIn(layoutWidth ?? Number.POSITIVE_INFINITY);
  // A file opening from the folder opens beside it, kept, and the folder
  // shows while the tab has room for both: as a split's divider narrows the
  // tab it folds away, and it comes back as the tab widens again. Measured
  // once the tab is laid out with a width.
  const isFileShown = file !== undefined;
  const [wasFileShown, setWasFileShown] = useState(isFileShown);
  let fitted = fold;
  if (wasFileShown !== isFileShown) {
    setWasFileShown(isFileShown);
    if (isFileShown) {
      fitted = KEPT_PANEL;
    }
  }
  const isFitted = isLaidOut && layoutWidth !== null && layoutWidth > 0;
  if (isFitted) {
    fitted = foldToWidth(
      fitted,
      layoutWidth,
      (width) => width - besideWidthIn(width) >= FILE_ROOM,
    );
  }
  if (fitted !== fold) {
    setFold(fitted);
  }
  const isFolderShown = showsPanel(fold);
  useEffect(() => {
    if (file === undefined) {
      folderFoldByTab.delete(tabId);
    } else if (isFitted) {
      folderFoldByTab.set(tabId, { file, fold });
    }
  }, [file, fold, isFitted, tabId]);
  // The folder's edge stops where the file beside it would have less than
  // its room, so dragging it never folds it away.
  const besideMax = Math.max(
    BESIDE_BOUNDS.min,
    Math.min(
      BESIDE_BOUNDS.max,
      (layoutWidth ?? Number.POSITIVE_INFINITY) - FILE_ROOM,
    ),
  );
  const clampBesideWidth = (width: number) =>
    Math.min(besideMax, Math.max(BESIDE_BOUNDS.min, Math.round(width)));
  const closeBeside = () => {
    go({ type: "closeFile" });
  };
  // A press on the file's own folder in the address shows the folder beside
  // the file, the file kept open. Pressed while it shows there, it leaves the
  // press to go to the folder, the file closed.
  const pressFolder = useEffectEvent((): boolean => {
    if (file === undefined) {
      return false;
    }
    const parent = folderOf(file);
    if (!isBesideLayout) {
      setFold(showPanel);
      router.history.push(
        fileHref(file, {
          source,
          tree: parent,
          ...(version === undefined ? {} : { version }),
        }),
      );
    } else if (folder?.hostPath === parent) {
      if (isFolderShown) {
        return false;
      }
      setFold(showPanel);
    } else {
      // Walked to another folder, or folded away in one: the file's own comes up.
      setFold(showPanel);
      go({
        path: "",
        root: parent === window.api.homeDir ? "~" : parent,
        select: relativeHostPath(parent, file) ?? undefined,
        type: "walk",
      });
    }
    return true;
  });
  useEffect(() => {
    takeFolderPress?.(() => pressFolder());
    return () => {
      takeFolderPress?.(undefined);
    };
  }, [takeFolderPress]);
  const onFolderChange = (next: FolderOnScreen | null) => {
    setFolder((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next,
    );
  };
  const isArrowHeld = useRef(false);
  const besideFolderRef = useRef<HTMLDivElement>(null);
  const besideFileRef = useRef<HTMLDivElement>(null);
  // The folder and the file land at their first fit, the folder folded away
  // in a narrow tab above all, and slide only for what comes after it.
  const isFitInstant = useInstantUntilFitted(isFitted, besideFolderRef);
  const heldShow = useRef<{ path: string; timer: number } | null>(null);
  const clearHeldShow = () => {
    if (heldShow.current) {
      window.clearTimeout(heldShow.current.timer);
      heldShow.current = null;
    }
  };
  const showHeld = () => {
    const held = heldShow.current;
    clearHeldShow();
    if (held) {
      showFile(held.path, { replace: true });
    }
  };
  useEffect(
    () => () => {
      if (heldShow.current) {
        window.clearTimeout(heldShow.current.timer);
      }
    },
    [],
  );
  // One click (or an arrow) on another file shows it, in the step already
  // up, the way the columns preview it; several show as a pile. A folder
  // picked, or none, leaves the file where it is: walking from folder to
  // folder never puts it away, and neither does a folder's listing arriving.
  const onBesidePick = (picked: ChosenItem[]) => {
    if (!isFileOpen) {
      return;
    }
    setBesidePicked((current) =>
      JSON.stringify(current) === JSON.stringify(picked) ? current : picked,
    );
    const [only] = picked;
    clearHeldShow();
    if (picked.length === 1 && only?.kind === "file" && only.path !== file) {
      // Held down, the arrows walk the folder as fast as the key repeats,
      // and the file the key stops on shows once it is let go of (or rests).
      if (isArrowHeld.current) {
        heldShow.current = {
          path: only.path,
          timer: window.setTimeout(showHeld, HELD_SHOW_REST_MS),
        };
      } else {
        showFile(only.path, { replace: true });
      }
    }
  };
  // The open file under the folder's root, for the folder to open with it
  // selected.
  const rootHostPath =
    root === "~"
      ? window.api.homeDir
      : root.startsWith("~/")
        ? `${window.api.homeDir}/${root.slice(2)}`
        : root;
  /** A file under the folder's root, as the folder selects it. */
  const selectOf = (hostPath: string) =>
    relativeHostPath(rootHostPath, hostPath) ?? undefined;
  // Several picked show as a pile in the file's place, so no row stands for it.
  const besideOpenPath =
    file !== undefined && besidePicked.length <= 1 ? selectOf(file) : undefined;
  const activeFile: FileTab | undefined = file
    ? { hostPath: file, name: segmentsOf(file).at(-1) ?? file }
    : undefined;
  // Every way into a file lands on this screen: a folder, a link in a reply,
  // a file card, the Finder handing one over. A file the person stays on in
  // the tab they are looking at is a file they opened, so it is told to
  // history here and nowhere else; one they step past on the way to another
  // is not.
  useEffect(() => {
    if (file === undefined || !isActiveTab) {
      return;
    }
    const timer = setTimeout(() => {
      noteFileOpened(file);
    }, OPENED_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [file, isActiveTab]);
  const isPageFile =
    activeFile !== undefined &&
    !source &&
    getFileType({ filename: activeFile.name }) === "html";
  // A copy a chat kept of the file is drawn over the file only where the
  // tab's row says which version it is, a chat's pane, and never over a
  // page's file, whose page draws in a guest of its own. Anywhere else the
  // copy takes the file's place, at its own address.
  const versionsOf = groupTab?.versionsOf;
  const isVersionOver =
    version !== undefined && versionsOf !== undefined && !isPageFile;
  const showVersionInPlace = useEffectEvent(() => {
    if (version !== undefined) {
      showFile(version, { replace: true });
    }
  });
  useEffect(() => {
    if (version !== undefined && !isVersionOver) {
      showVersionInPlace();
    }
  }, [version, isVersionOver]);
  // A page's file is drawn as its page inside the viewer: a page tab of the
  // file tab's own, in a group named for the tab so no strip lists it, sent
  // to the file the tab shows and closed when the tab moves off a page's file
  // or goes. Shown only while this screen's tab is the one up and on screen:
  // a tab behind, or a pane put away, keeps its page parked rather than
  // drawn. Its reload and zoom go into the row the way a page tab's do; its
  // menu is the file's own.
  const hostGroup = hostGroupOf(tabId);
  // The file the tab shows when it was not there when last asked, which the
  // tab shows in its place (`NotFound`) until it is back.
  const [missing, setMissing] = useState<string>();
  const isMissing = activeFile !== undefined && missing === activeFile.hostPath;
  const isFileGone = useWatchedFileGone(file);
  const [askedAgain, setAskedAgain] = useState(0);
  // A page a link from outside named while nothing was there (`fromLink`)
  // is drawn only once the file there is found unmarked, asked again each
  // time the file is looked for; one that carries the downloaded mark opens
  // its folder with it selected, as a link to it would have. Until then the
  // tab shows nothing.
  const isLinkPage = fromLink === true && isPageFile && !isMissing;
  const isUnmarked = useUnmarkedPage({
    look: `${String(isFileGone)} ${askedAgain}`,
    onMarked: (marked) => {
      router.history.replace(
        folderHref(folderOf(marked), {
          select: segmentsOf(marked).at(-1) ?? marked,
        }),
      );
    },
    page: isLinkPage ? activeFile.hostPath : undefined,
  });
  const isMarkUnread = isLinkPage && !isUnmarked;
  const hostedFile =
    isPageFile && !isMissing && !isMarkUnread ? activeFile.hostPath : undefined;
  // A group's tab is drawn only while it is up on its side, so this screen
  // goes whenever another tab comes up there; its page stays live for it.
  const keepsHostedPage = useKeepsHostedPage(tabId);
  const {
    release: releaseHosted,
    setSlot,
    tabId: hostedTabId,
  } = useHostedPage({
    group: hostGroup,
    host: {
      chrome: {
        fieldInto: rowField ?? null,
        into: null,
        reloadInto: rowReload ?? null,
      },
      isActive: isActiveTab && (groupTab?.isShown ?? true),
    },
    ...(groupTab ? { keepsPage: keepsHostedPage } : {}),
    // At the place in it a link named, which only a page's file has.
    url:
      hostedFile === undefined
        ? undefined
        : `${fileUrlOf(hostedFile)}${place ?? ""}`,
  });
  // The element the page is drawn into, which the window hands the keyboard
  // to by handing it to the page (`keyboard-home.ts`).
  const [pageSlot, setPageSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!pageSlot || hostedTabId === undefined) {
      return;
    }
    const target = browserTargetOf(hostedTabId);
    return setHomeFocus(pageSlot, {
      focus: () => {
        takeKeyboardOnArrival(target);
      },
      holds: () => pageHoldingKeyboard() === target,
    });
  }, [pageSlot, hostedTabId]);
  // A link the page follows moves the tab: to another file, which the tab
  // shows in this one's place while the step stays in the page's own
  // history (which back walks first), or off the computer, where the tab
  // becomes the page at that address and back returns here. A step past
  // either end of the page's history is the tab's own: in a group, by the
  // rule its row's arrows take, so a press there never goes where they can't.
  useHostedPageNavigation(
    hostedTabId === undefined ? undefined : browserTargetOf(hostedTabId),
    hostedFile === undefined ? undefined : fileUrlOf(hostedFile),
    hostGroup,
    (step) => {
      if (groupTab && (step.kind === "back" || step.kind === "forward")) {
        groupTab.step(step.kind);
        return;
      }
      if (step.kind === "back") {
        leaveFile();
        return;
      }
      if (step.kind === "forward") {
        const canGoForward =
          router.history.location.state.__TSR_index < router.history.length - 1;
        if (canGoForward) {
          router.history.forward();
        }
        return;
      }
      if (step.kind === "file") {
        // Another page goes on in the page, whose own history holds the
        // step. A file of another kind puts the page away blank, with no
        // history to walk back to the file, so the step is the tab's.
        showFile(step.path, {
          replace: getFileType({ filename: step.path }) === "html",
        });
        return;
      }
      if (hostedTabId === undefined) {
        return;
      }
      // The page goes on as the tab's, so leaving this screen must not
      // close it with the rest of the pages drawn here.
      releaseHosted(hostedTabId);
      if (groupTab) {
        changeTabs("pageTakesOver", {
          page: hostedTabId,
          tab: groupTab.id,
          url: step.url,
        });
        return;
      }
      const group = newSiteGroup();
      changeTabs("moveToGroup", hostedTabId, group);
      router.history.push(pageHrefOf(group));
    },
  );
  const [editTabs, setEditTabs] = useAtom(pageEditTabsAtom);
  // The page answers print, reload, zoom and Edit Page for its side, as a
  // page tab does.
  useEffect(() => {
    if (!pageSlot || hostedTabId === undefined) {
      return;
    }
    return answerForPage(() => pageSlot, browserTargetOf(hostedTabId), {
      editPage: () => {
        setEditTabs((current) => withPageEditToggled(current, hostedTabId));
      },
    });
  }, [pageSlot, hostedTabId, setEditTabs]);
  // Edit belongs to the file it was switched on for: leafing to another file
  // in the folder, or leaving, shows the next one as its page.
  useEffect(() => {
    if (hostedTabId === undefined) {
      return;
    }
    return () => {
      // Left as it was when the file was never in Edit, so the window's other
      // screens, which read which pages are, have nothing to draw again.
      setEditTabs((current) =>
        hostedTabId in current ? omit(current, [hostedTabId]) : current,
      );
    };
  }, [hostedTabId, hostedFile, setEditTabs]);
  // How the agent reaches the file, when a granted folder covers it: the one
  // thing the conversation is told about the file that the person is not.
  const activeMount = activeFile
    ? reachablePath(activeFile.hostPath, reach.data?.folders ?? {})
    : undefined;

  // Several picked stand in the file's place, so the row, a draft and the
  // conversation are told about them rather than the file under the pile.
  const isSeveralPicked = isFileOpen && besidePicked.length > 1;
  const shownFile = isSeveralPicked ? undefined : activeFile;
  useTabSurface(
    "picked",
    isSeveralPicked
      ? {
          count: besidePicked.length,
          ...(folder && root !== RECENTS_ROOT
            ? { folder: { hostPath: folder.hostPath, walked: folder.walked } }
            : {}),
        }
      : null,
  );
  useTabSurface(
    "walked",
    activeFile || !folder
      ? null
      : { hostPath: folder.hostPath, walked: folder.walked },
  );
  useTabSurface(
    "view",
    shownFile
      ? {
          file: {
            ...(activeMount === undefined ? {} : { mount: activeMount }),
            name: shownFile.name,
            path: shownFile.hostPath,
          },
          screen: "file",
        }
      : folder
        ? {
            folder: {
              display: folder.display,
              ...(folder.mount ? { mount: folder.mount } : {}),
              selected: folder.selected,
            },
            screen: "computer",
          }
        : // The computer with no folder on it: the recents with nothing
          // selected, or a folder not yet read. Said as such, so the answer
          // is never a screen or a folder the user has left.
          { screen: "computer" },
  );
  // The same folder and selection by host path, for a draft's chip. Only
  // for the window's own tabs: a draft's band has a Finder of its own.
  const finderFolder = shownFile || groupTab ? null : folder;
  useTabSurface(
    "finder",
    finderFolder && {
      folder: finderFolder.hostPath,
      selected: finderFolder.selectedItems,
    },
  );

  // A missing file stays in its tab, saying so in place of the viewer, as a
  // browser tab stays at a page that failed to load: a tab never closes or
  // steps back on its own because something outside the app moved its file.
  // Beside its folder, it slides away and leaves the folder, which is where
  // the tab stands. Asked as the file opens and again whenever its watch says
  // it went or came back, so it shows again once it is back. A file the
  // system refuses, or the app's own data the channel forbids, stays the same
  // way, saying whose refusal it is in place of the viewer (with the ways past
  // one macOS made), and is asked again once the person picks its folder.
  const [refused, setRefused] = useState<{
    file: string;
    reason: ComputerRefusal["reason"];
  } | null>(null);
  const fileGone = useEffectEvent((gone: string) => {
    // A version shown over a file that has gone since takes the file's
    // place, where Restore puts the file back.
    if (version !== undefined) {
      showFile(version, { replace: true });
      return;
    }
    if (isFileOpen) {
      closeBeside();
      return;
    }
    setMissing(gone);
  });
  // A version shown over the file whose copy has gone since, as a chat keeps
  // only so many, leaves the file showing.
  const isVersionGone = useWatchedFileGone(isVersionOver ? version : undefined);
  const versionGone = useEffectEvent(() => {
    if (file === undefined) {
      return;
    }
    toast.error(
      `Couldn’t find that version of “${segmentsOf(file).at(-1) ?? file}”`,
    );
    showFile(file, { replace: true });
  });
  useEffect(() => {
    if (!isVersionOver || version === undefined) {
      return;
    }
    const controller = new AbortController();
    void firstByteOf(version, controller.signal).then((response) => {
      if (response?.status === 404 && !controller.signal.aborted) {
        versionGone();
      }
    });
    return () => {
      controller.abort();
    };
  }, [version, isVersionOver, isVersionGone]);
  useEffect(() => {
    if (!file) {
      return;
    }
    const controller = new AbortController();
    void firstByteOf(file, controller.signal).then((response) => {
      if (!response || controller.signal.aborted) {
        return;
      }
      const reason =
        response.status === 403
          ? response.headers.get(COMPUTER_FILE_REFUSAL_HEADER)
          : null;
      // A refusal with no reason the system gave is the app's own data.
      const refusal =
        response.status !== 403
          ? null
          : reason === "system" || reason === "account"
            ? reason
            : "app";
      setRefused(refusal ? { file, reason: refusal } : null);
      if (response.status === 404) {
        fileGone(file);
      } else {
        setMissing(undefined);
      }
    });
    return () => {
      controller.abort();
    };
    // Once per file the tab shows, once more if it goes, and again after a
    // pick that may have let the app in.
  }, [file, isFileGone, askedAgain]);
  const refusedView =
    activeFile && refused?.file === activeFile.hostPath ? (
      <NotPermitted
        onGranted={() => {
          setAskedAgain((count) => count + 1);
        }}
        refusal={{
          display: folderOf(activeFile.hostPath),
          kind: "refused",
          // The app's own data is named by the file itself.
          path:
            refused.reason === "app"
              ? activeFile.hostPath
              : folderOf(activeFile.hostPath),
          reason: refused.reason,
        }}
      />
    ) : isMissing ? (
      <NotFound
        hostPath={activeFile.hostPath}
        kind="file"
        onShowFolder={() => {
          void nearestFolderThere(folderOf(activeFile.hostPath)).then(
            (there) => {
              router.history.push(folderHref(there));
            },
          );
        }}
        onTryAgain={() => {
          setAskedAgain((count) => count + 1);
        }}
      />
    ) : null;
  const fileInfo = useFileInfo({
    belowRow: isBesideLayout,
    element: layout,
    file: activeFile?.hostPath,
    folder:
      folder?.hostPath && folder.hostPath !== RECENTS_ROOT
        ? folder.hostPath
        : undefined,
  });
  // Watched, so the viewer shows the file as it is rather than as it was
  // opened: a write lands in the open tab.
  const activeFileUrl = useWatchedFileUrl(activeFile?.hostPath);
  const viewerFile =
    activeFile && activeFileUrl !== undefined
      ? {
          filename: activeFile.name,
          hostPath: activeFile.hostPath,
          url: activeFileUrl,
        }
      : undefined;
  // A copy a chat kept of the file, drawn over the file, which stays open
  // under it, out of reach: Restore shows what it put back there without
  // opening the file again. It is read only, and the version row takes the
  // place of the row with the file's actions, its own aimed at the copy.
  // It stays out of sight until it has the copy to show, so what was there
  // stays in view until then: the file, or the copy shown before it, which
  // stays under it a while for that.
  const over = isVersionOver ? version : undefined;
  const [overShown, setOverShown] = useState(over);
  const [under, setUnder] = useState<string>();
  if (over !== overShown) {
    setOverShown(over);
    setUnder(over === undefined ? undefined : overShown);
  }
  useEffect(() => {
    if (under === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setUnder(undefined);
    }, UNDER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [under]);
  const versionLayer = (copy: string, { isUnder }: { isUnder: boolean }) => (
    <div
      className={cn(
        "absolute inset-0 bg-background",
        !isUnder && "has-[[data-file-loading=quiet]]:invisible",
      )}
      data-version-over={isUnder ? undefined : ""}
      data-version-under={isUnder ? "" : undefined}
      inert={isUnder}
      key={copy}
    >
      {versionsOf && (
        <ShownVersion chatId={versionsOf} copy={copy}>
          <FileViewer
            actionsInto={null}
            className={FULL_BLEED}
            editable={false}
            file={{
              filename: segmentsOf(copy).at(-1) ?? copy,
              hostPath: copy,
              url: getComputerFileUrl({ hostPath: copy }),
            }}
          />
        </ShownVersion>
      )}
    </div>
  );
  const versionOver =
    over !== undefined && viewerFile ? (
      <>
        {under !== undefined && versionLayer(under, { isUnder: true })}
        {versionLayer(over, { isUnder: false })}
      </>
    ) : null;

  // Every control for the file goes where its actions do: in the view's row
  // under the bookmarks bar, where the tab has that row, and the address
  // row's tail where it does not.
  const fileActionsInto = rowView === undefined ? rowTail : rowView;
  // A file in a tab of its own wears the view's row for its actions alone;
  // `rowTail` here puts them back in the address row and drops that row.
  const ownTabActionsInto = fileActionsInto;
  // The room the file has beside its folder. Short of its least, as with the
  // folder summoned into a narrow split, its format's controls keep a row of
  // their own.
  const fileRoom =
    (layoutWidth ?? Number.POSITIVE_INFINITY) -
    (isFileOpen && isFolderShown ? besideWidth : 0);
  const sharesRow =
    isBesideLayout && rowViewTools !== undefined && fileRoom >= SHARED_ROW_ROOM;
  // The page's file drawn into the slot the viewer gives it: square at the
  // bottom left while something stands against it, and at the right
  // whatever the pane's own corner is; the pane's corners when nothing does.
  const pageInSlot = (isBesideSomething: boolean) =>
    isMarkUnread
      ? { page: <div className="h-full" /> }
      : hostedFile === undefined
        ? {}
        : {
            ...(hostedTabId === undefined
              ? {}
              : {
                  pageEdit: <PageEditMenuItem tabId={hostedTabId} />,
                  pageMenu: (
                    <PageMenuItems targetId={browserTargetOf(hostedTabId)} />
                  ),
                }),
            page: (
              <div
                className={
                  isBesideSomething
                    ? "h-full [--guest-bottom-radius:0_var(--pane-bottom-right-radius,var(--pane-radius))]"
                    : "h-full"
                }
                // After the file list: the page has the keyboard when the
                // folder beside it is put away.
                data-keyboard-home="2"
                // The page a side's chords mean (`pageOfSide`).
                {...(hostedTabId === undefined
                  ? {}
                  : { "data-hosted-page-tab": hostedTabId })}
                ref={(element) => {
                  setSlot(element);
                  setPageSlot(element);
                }}
              />
            ),
          };
  // What the document links to opens where the folder's rows do: in this
  // tab, unless a tab of its own is asked for; a folder opens as the Finder
  // standing in it.
  const openLinkedFile = (hostPath: string, options?: OpenOptions) => {
    if (hostPath.endsWith("/")) {
      openScreen(folderHref(hostPath.slice(0, -1)), {
        here: true,
        ...options,
      });
    } else if (asksOwnPlace(options)) {
      openScreen(
        fileHref(hostPath, {
          ...(options?.place === undefined ? {} : { place: options.place }),
          ...(tree === undefined ? {} : { tree }),
        }),
        options,
      );
    } else {
      showFile(
        hostPath,
        options?.place === undefined ? {} : { place: options.place },
      );
    }
  };

  // Steady, so the folder is not drawn again each time this screen is.
  const folderHandlers = useSteadyCallbacks({
    go,
    onBesidePick,
    onFolderChange,
    onInfoSelection: fileInfo.props.onInfoSelection,
    onInfoShow: fileInfo.props.onInfoShow,
    onOpenFile: (tab: FileTab) => {
      if (isFileOpen) {
        showFile(tab.hostPath, { replace: true });
      } else {
        openFile(tab);
      }
    },
    onQuickLook: quickLook.props.onQuickLook,
    onQuickLookFollow: quickLook.props.onQuickLookFollow,
  });
  const folderInfoProps = {
    onInfoSelection: folderHandlers.onInfoSelection,
    onInfoShow: folderHandlers.onInfoShow,
  };
  const folderQuickLookProps = {
    onQuickLook: folderHandlers.onQuickLook,
    onQuickLookFollow: folderHandlers.onQuickLookFollow,
    quickLookOpen: quickLook.props.quickLookOpen,
  };

  if (isBesideLayout) {
    const fileOffset = isFolderShown ? besideWidth : 0;
    // Shown while the folder is beside the file, to put the file away from
    // it. With the folder put away the file is the tab's page, and the tab's
    // own close is the one close it wears.
    const closeButton = (
      <ToolbarTooltip label="Close the file">
        <Button
          aria-label="Close the file"
          className={toolbarClassName({
            className: "shrink-0",
            pressed: false,
          })}
          onClick={closeBeside}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon className="size-4" />
        </Button>
      </ToolbarTooltip>
    );
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div
          className="@container/beside relative flex min-h-0 flex-1 overflow-hidden"
          // Escape puts the file away, as the × does, when nothing in the
          // tab answered it first: a field being typed in, or a menu or
          // Quick Look, which sit outside this element.
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              isArrowHeld.current = event.repeat;
            }
            // The card goes before the file does.
            if (fileInfo.closeOnEscape(event)) {
              return;
            }
            if (
              isFileOpen &&
              scrollOpenFileOnSpace(event, {
                file: besideFileRef.current,
                folder: besideFolderRef.current,
              })
            ) {
              event.preventDefault();
              return;
            }
            if (
              event.key !== "Escape" ||
              !isFileOpen ||
              event.defaultPrevented ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              !(event.target instanceof Node) ||
              !event.currentTarget.contains(event.target) ||
              isTypingTarget(event.target)
            ) {
              return;
            }
            event.preventDefault();
            closeBeside();
          }}
          onKeyUp={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              isArrowHeld.current = false;
              showHeld();
            }
          }}
          ref={setLayout}
        >
          {/* While a split's divider or a tab is held, the folder and the
              file follow the tab's width at once, folding included: a slide
              started at every step would trail the divider. */}
          <div
            className={cn(
              "relative h-full shrink-0 overflow-hidden transition-[width] in-data-tab-held:transition-none",
              BESIDE_MOTION_CLASSNAME,
              (draggedWidth !== null || isFitInstant) && "transition-none",
            )}
            // Folded away, nothing in it takes the keyboard.
            inert={isFileOpen && !isFolderShown}
            ref={besideFolderRef}
            style={{ width: isFileOpen ? fileOffset : "100%" }}
          >
            {/* Never narrower than it stands beside the file, so folding it
                away and back covers and uncovers it as it was laid out. */}
            <div
              className="h-full"
              style={
                isFileOpen || isClosing ? { minWidth: besideWidth } : undefined
              }
            >
              <ComputerPage
                {...(isFileOpen || isClosing
                  ? {
                      beside: {
                        isClosing,
                        isFolderShown,
                        isResizing: draggedWidth !== null,
                        onPick: folderHandlers.onBesidePick,
                        ...(besideOpenPath === undefined
                          ? {}
                          : { openPath: besideOpenPath }),
                        ...(hostedTabId === undefined
                          ? {}
                          : { page: browserTargetOf(hostedTabId) }),
                        pickedInto: pickedSlot,
                        toggle: (
                          <FolderToggle
                            isOpen={isFolderShown}
                            onToggle={() => {
                              setFold(togglePanel);
                            }}
                          />
                        ),
                        width: besideWidth,
                      },
                    }
                  : {})}
                onFolderChange={folderHandlers.onFolderChange}
                onOpenFile={folderHandlers.onOpenFile}
                path={path}
                query={query}
                root={root}
                arrivals={arrivals}
                go={folderHandlers.go}
                select={select}
                toolsInRow
                view={view}
                {...(isFileOpen ? {} : folderQuickLookProps)}
                {...folderInfoProps}
              />
            </div>
          </div>
          {isFileOpen && isFolderShown && (
            <div
              className="absolute inset-y-0 w-0"
              style={{ left: besideWidth }}
            >
              <ResizeHandle
                anchor={() => layout?.getBoundingClientRect().left}
                className="left-0 -translate-x-1/2"
                collapse={{
                  below: BESIDE_BOUNDS.collapse ?? 0,
                  onCollapse: () => {
                    draggedWidthNow.current = null;
                    setDraggedWidth(null);
                    setFold(hidePanel);
                  },
                }}
                getWidth={() => besideWidth}
                grows="right"
                label="Resize the folder"
                max={besideMax}
                min={BESIDE_BOUNDS.min}
                onReset={() => {
                  setStoredBesideWidth(BESIDE_BOUNDS.initial);
                }}
                onResize={(width) => {
                  draggedWidthNow.current = clampBesideWidth(width);
                  setDraggedWidth(draggedWidthNow.current);
                }}
                onResizeEnd={() => {
                  if (draggedWidthNow.current !== null) {
                    setStoredBesideWidth(draggedWidthNow.current);
                  }
                  draggedWidthNow.current = null;
                  setDraggedWidth(null);
                }}
                onResizeStart={() => {
                  draggedWidthNow.current = besideWidth;
                  setDraggedWidth(besideWidth);
                }}
                value={besideWidth}
              />
            </div>
          )}
          <div
            className="relative h-full min-w-0 flex-1 overflow-hidden"
            ref={besideFileRef}
          >
            <AnimatePresence
              onExitComplete={() => {
                setClosing(false);
              }}
            >
              {activeFile &&
                viewerFile && (
                  // As wide as it will be from the start, so the file slides in
                  // whole rather than unfolding from a sliver. Only the
                  // folder's offset slides; the width is the rest of the tab
                  // after it, so it follows the tab as the tab resizes.
                  <motion.div
                    className={cn(
                      "absolute inset-y-0 left-0 w-[calc(100cqw-var(--beside-offset))] bg-background transition-[--beside-offset] in-data-tab-held:transition-none",
                      BESIDE_MOTION_CLASSNAME,
                      (draggedWidth !== null || isFitInstant) &&
                        "transition-none",
                      isFolderShown && "border-l border-border",
                    )}
                    exit={{ opacity: 0 }}
                    key="file"
                    // A CSS variable, which motion sets on the element but its
                    // style type has no name for.
                    style={
                      { "--beside-offset": `${fileOffset}px` } as MotionStyle
                    }
                    transition={BESIDE_EXIT_TRANSITION}
                  >
                    <WhilePresent>
                      {(isPresent) => (
                        <FileOpenContext value={openLinkedFile}>
                          <LinkSurface
                            base={folderOf(activeFile.hostPath)}
                            openFile={openLinkedFile}
                          >
                            {besidePicked.length > 1 ? (
                              <>
                                <div className="flex size-full">
                                  <SeveralPicked items={besidePicked} />
                                </div>
                                {isPresent &&
                                  fileActionsInto &&
                                  createPortal(
                                    <>
                                      <div
                                        className="flex items-center gap-0.5"
                                        ref={setPickedSlot}
                                      />
                                      {isFolderShown ? closeButton : null}
                                    </>,
                                    fileActionsInto,
                                  )}
                              </>
                            ) : (
                              <div
                                className={cn(
                                  "relative size-full",
                                  // Square at the bottom left against the folder.
                                  isFolderShown &&
                                    "[--guest-bottom-radius:0_var(--pane-bottom-right-radius,var(--pane-radius))]",
                                )}
                              >
                                <div className="contents" inert={isVersionOver}>
                                  {refusedView ?? (
                                    <FileViewer
                                      // Its actions leave the row with it, for the
                                      // folder's own to come back.
                                      actionsInto={
                                        isPresent && !isVersionOver
                                          ? fileActionsInto
                                          : null
                                      }
                                      actionsTrail={
                                        isFolderShown ? closeButton : null
                                      }
                                      {...(sharesRow
                                        ? {
                                            toolbarInto:
                                              isPresent && !isVersionOver
                                                ? rowViewTools
                                                : null,
                                          }
                                        : {})}
                                      // A tab opened behind waits to be looked at.
                                      autoPlay={isActiveTab}
                                      className={FULL_BLEED}
                                      editable
                                      file={viewerFile}
                                      keyboardHome
                                      key={activeFile.hostPath}
                                      {...(page === undefined
                                        ? {}
                                        : { atPage: page })}
                                      onInfo={fileInfo.openOnFile}
                                      {...pageInSlot(isFolderShown)}
                                    />
                                  )}
                                </div>
                                {versionOver}
                                {/* A page in Edit keeps its asks in its own dock instead. */}
                                {!(
                                  hostedTabId !== undefined &&
                                  editTabs[hostedTabId]
                                ) && (
                                  <AskTray
                                    path={activeFile.hostPath}
                                    tabId={groupTab?.id}
                                  />
                                )}
                              </div>
                            )}
                          </LinkSurface>
                        </FileOpenContext>
                      )}
                    </WhilePresent>
                  </motion.div>
                )}
            </AnimatePresence>
          </div>
          {fileInfo.card}
        </div>
        {quickLook.dialog}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" ref={setLayout}>
      <div className="relative min-h-0 flex-1">
        {activeFile && viewerFile ? (
          // Where the file sits on the Mac is the row above, which every tab
          // wears, so the viewer is the whole of the tab.
          <LinkSurface base={folderOf(activeFile.hostPath)}>
            <div className="contents" inert={isVersionOver}>
              {refusedView ?? (
                <FileViewer
                  actionsInto={isVersionOver ? null : ownTabActionsInto}
                  className={FULL_BLEED}
                  editable
                  file={viewerFile}
                  keyboardHome
                  key={activeFile.hostPath}
                  {...(page === undefined ? {} : { atPage: page })}
                  onInfo={fileInfo.openOnFile}
                  {...pageInSlot(false)}
                  {...(source
                    ? {
                        // The tab turns back into the page, the way it arrives
                        // at a page's file from anywhere.
                        onLeaveSource: () => {
                          router.history.push(fileHref(activeFile.hostPath));
                        },
                      }
                    : {})}
                />
              )}
            </div>
            {versionOver}
          </LinkSurface>
        ) : (
          <ComputerPage
            onFolderChange={folderHandlers.onFolderChange}
            onOpenFile={folderHandlers.onOpenFile}
            path={path}
            query={query}
            root={root}
            arrivals={arrivals}
            go={folderHandlers.go}
            select={select}
            view={view}
            {...folderQuickLookProps}
            {...folderInfoProps}
          />
        )}
        {/* A page in Edit keeps its asks in its own dock instead. */}
        {activeFile &&
          !(hostedTabId !== undefined && editTabs[hostedTabId]) && (
            <AskTray path={activeFile.hostPath} tabId={groupTab?.id} />
          )}
        {fileInfo.card}
      </div>
      {quickLook.dialog}
    </div>
  );
}

/** Renders its children with whether they are still present, or on their way out of an `AnimatePresence`. */
function WhilePresent({
  children,
}: {
  children: (isPresent: boolean) => ReactNode;
}) {
  const isPresent = useIsPresent();
  return children(isPresent);
}

/** Several picked in the folder beside a file: the last few as a loose pile in the file's place. */
function SeveralPicked({ items }: { items: ChosenItem[] }) {
  const { resolvedTheme } = useTheme();
  const shown = items.slice(-PILE_POSES.length);
  const poses = PILE_POSES.slice(-shown.length);
  const files = items.filter((item) => item.kind === "file").length;
  const folders = items.length - files;
  // A thumbnail is sized by its own shape, so one still loading is drawn at
  // no size and its ring and ground show as a speck; each stays hidden until
  // it has loaded.
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());
  const kinds = [
    folders > 0 && `${folders} ${folders === 1 ? "folder" : "folders"}`,
    files > 0 && `${files} ${files === 1 ? "document" : "documents"}`,
  ].filter(Boolean);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6">
      <div className="relative h-64 w-72">
        {shown.map((item, index) => {
          const pose = poses[index] ?? { rotate: 0, x: 0, y: 0 };
          return (
            <img
              alt=""
              className={cn(
                "absolute inset-0 m-auto max-h-full max-w-full rounded-md bg-card object-contain shadow-md ring-1 ring-black/10",
                !loaded.has(item.path) && "invisible",
              )}
              key={item.path}
              onLoad={() => {
                setLoaded((before) => new Set(before).add(item.path));
              }}
              src={getComputerThumbnailUrl({
                hostPath: item.path,
                size: 512,
                theme: resolvedTheme === "dark" ? "dark" : "light",
              })}
              style={{
                transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg)`,
              }}
            />
          );
        })}
      </div>
      <div className="text-center">
        <div className="text-sm font-semibold">{items.length} items</div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {kinds.join(", ")}
        </div>
      </div>
    </div>
  );
}

/** Puts the folder beside a file away and brings it back, at the far left of the tab's row. */
function FolderToggle({
  isOpen,
  onToggle,
}: {
  isOpen: boolean;
  onToggle: () => void;
}) {
  const label = isOpen ? "Hide the folder" : "Show the folder";
  return (
    <ToolbarTooltip label={label}>
      <Button
        aria-label={label}
        aria-pressed={isOpen}
        className={toolbarClassName({ className: "shrink-0", pressed: false })}
        onClick={onToggle}
        size="icon-sm"
        variant="ghost"
      >
        <SidebarSimpleIcon className="size-4" />
      </Button>
    </ToolbarTooltip>
  );
}

/**
 * The answer to asking for a file's first byte, which says whether the file
 * is there and the app may read it. Nothing when the channel is not up or the
 * request was cut off, which says nothing about the file.
 */
async function firstByteOf(hostPath: string, signal: AbortSignal) {
  try {
    return await fetch(getComputerFileUrl({ hostPath }), {
      headers: { Range: "bytes=0-0" },
      signal,
    });
  } catch {
    return null;
  }
}
