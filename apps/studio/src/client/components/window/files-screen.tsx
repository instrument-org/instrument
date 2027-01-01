import { shownName, nameOnDisk } from "@instrument-org/shared";
import { fileLine } from "@/client/components/toast-leads";
import { isZipName, zipOpensInPlace } from "@/client/lib/extract-zip";
import { type DrawnIn } from "@/shared/kept-state";
import { type FileTab } from "@/client/atoms/window";
import { FileViewer } from "@/client/components/file-viewer";
import { useIsActiveTab, useTabId } from "@/client/hooks/use-active-tab";
import { noteFileOpened } from "@/client/hooks/use-recent-files";
import { isInViewByAgent, seeFileShown } from "./agent-in-view";
import {
  useWatchedFileGone,
  useWatchedFileUrl,
} from "@/client/hooks/use-watched-file-url";
import {
  getComputerFileAddress,
  getComputerFileUrl,
  KEPT_COPY,
} from "@/client/lib/computer-file-url";
import { fileUrlOf } from "@/shared/file-url";
import { COMPUTER_FILE_REFUSAL_HEADER } from "@/shared/computer-file-refusal";
import { getFileType } from "@/shared/get-file-type";
import { showChatPicture, useChatPictures } from "@/client/lib/chat-pictures";
import { answerCommands } from "@/client/lib/keyboard-place";
import { printFile } from "@/client/lib/print-file";
import { isPrintableFile } from "@/shared/print-file";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import {
  pageHoldingKeyboard,
  takeKeyboardOnArrival,
} from "@/client/lib/page-keyboard";
import { setHomeFocus } from "@/client/lib/keyboard-home";
import { togglePlayerIn } from "@/client/lib/media-players";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref, RECENTS_ROOT } from "@/shared/computer-href";
import { type ComputerRefusal } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useContext, useEffect, useEffectEvent, useState } from "react";
import {
  type PictureSteps,
  PictureStepsContext,
} from "@/client/components/picture-steps";
import { answerForPage } from "@/client/lib/page-chords";
import { useCloudDownload } from "@/client/hooks/use-cloud-downloads";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { toast } from "@/client/lib/toast";

import { AskTray } from "./ask-tray";
import { ComputerPage } from "./computer-page";
import { nearestFolderThere, NotFound } from "./not-found";
import { type FolderOnScreen } from "./use-tell-folder";
import { NotPermitted } from "./not-permitted";
import { useWindow } from "./context";
import { reachablePath } from "@/shared/window/file-tabs";
import { ShownVersion } from "./file-versions";
import { useGroupTab, useTabStanding } from "./group-tab";
import { type SettledStep } from "./files-step";
import { useFilesStep } from "./use-files-step";
import { useICloudFileWait } from "./use-icloud-file-wait";
import { useUnmarkedPage } from "./use-unmarked-page";
import { folderOf, relativeHostPath } from "@/shared/window/host-path";
import {
  useHostedPage,
  useHostedPageNavigation,
  useKeepsHostedPage,
} from "./hosted-page";
import { LinkSurface } from "./link-surface";
import { PageMenuItems } from "./page-menu-items";
import { useFileInfo } from "./file-info";
import { useQuickLook } from "./quick-look";
import { RowSlotsContext } from "./row-slots";
import { useTabSurface } from "./tab-surface";
import { useWindowTabsChange } from "./window-tabs";

/** A viewer that is the whole of its tab: no card of its own inside the pane's. */
const FULL_BLEED = "h-full rounded-none shadow-none";

/** How long a file is up before it is one the person opened. */
const OPENED_AFTER_MS = 3000;
/**
 * How long a version stays under the next one opened over the file, past the
 * half second after which the next one shows its spinner over it anyway.
 */
const UNDER_MS = 1000;

/**
 * This Mac shows a folder or a file in the current tab; Space previews the
 * selection in Quick Look.
 *
 * A file opened from the folder opens in a tab of its own, the way the
 * Finder hands a file to its app, so the folder stays as it was: in a group,
 * on the right side (`openBesideChat`), and as a tab of the window's own
 * anywhere else. A file shows the same however it was reached.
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
   * there is none), and the folder, how it is laid out, and what is
   * selected and searched for in it.
   */
  step: SettledStep;
}) {
  // The window's tab this screen is in, when it is the tab's own route.
  const appTabId = useTabId();
  // The tab of a chat's or a draft's group this screen is in, when it is
  // not one of the window's own.
  const groupTab = useGroupTab();
  // The tab this screen is in, of a group or the window's own.
  const tabId = groupTab?.id ?? appTabId;
  // Where the tab stands is the address's alone; every change to it goes
  // through `go`.
  const { arrivals, go, opened, step: here } = useFilesStep(routed, tabId);
  const {
    file,
    fromLink,
    page,
    path,
    place,
    query,
    root,
    select,
    time,
    version,
    view,
  } = here;
  const source = here.source ?? false;
  const { openScreen } = useWindow();
  const {
    field: rowField,
    menu: rowMenu,
    reload: rowReload,
  } = useContext(RowSlotsContext);
  // Changes to the tabs only: nothing here is drawn from them, so a change
  // to them leaves the screen as it is.
  const changeTabs = useWindowTabsChange();
  // Whether the window's tab this screen is in is the one up.
  const isActiveTab = useIsActiveTab();
  const router = useRouter();
  const { isShown } = useTabStanding();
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
  // A file opened from the folder leaves the folder where it is and opens
  // in a tab of its own: in a group, beside this tab as a click in a chat
  // opens what it names (`openBesideChat`).
  const openFile = (tab: FileTab) => {
    // A zip opens like a folder, in this tab, where the system's file
    // manager opens one that way (`zipOpensInPlace`).
    if (isZipName(tab.name) && zipOpensInPlace()) {
      showFile(tab.hostPath);
      return;
    }
    openScreen(
      fileHref(tab.hostPath),
      groupTab
        ? { from: { kind: "besideTab", tab: groupTab.id } }
        : { gesture: "newTab" },
    );
  };
  const quickLook = useQuickLook({ openFile });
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
  /**
   * Another file in this tab's place: the folder and the crumbs follow it.
   * `replace` for a file the tab moves to within the step on screen: one the
   * hosted page itself went to, whose step is in the page's own history and
   * not a second time in the tab's, or a picture stepped to from another of
   * its set, which Back passes over as Preview's steps are.
   */
  const showFile = (hostPath: string, { replace = false } = {}) => {
    go({
      file: hostPath,
      select: selectOf(hostPath),
      type: replace ? "followFile" : "openFile",
    });
  };
  const [layout, setLayout] = useState<HTMLDivElement | null>(null);
  // Space plays and pauses the video or sound on screen wherever the keyboard
  // is, but for the columns' preview, where it is Quick Look's
  // (`togglePlayerIn`). Inside the player the key is the player's own, and it
  // goes no further than this screen, so a dialog over it keeps its own.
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
  const onFolderChange = (next: FolderOnScreen | null) => {
    setFolder((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next,
    );
  };
  const activeFile: FileTab | undefined = file
    ? { hostPath: file, name: shownName(file) }
    : undefined;
  // Every way into a file lands on this screen: a folder, a link in a reply,
  // a file card, the Finder handing one over. A file the person stays on in
  // the tab they are looking at is a file they opened, so it is told to
  // history here and nowhere else; one they step past on the way to another,
  // or one an agent put in view, is not.
  useEffect(() => {
    seeFileShown({ file, isShown: isActiveTab, tabId });
    if (file === undefined || !isActiveTab) {
      return;
    }
    const timer = setTimeout(() => {
      if (!isInViewByAgent(tabId)) {
        noteFileOpened(file);
      }
    }, OPENED_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [file, isActiveTab, tabId]);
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
  // A picture of the chat beside the tab steps through the chat's pictures
  // in the tab's place, and the chat marks the one shown while it is on
  // screen. Only the pictures the chat has drawn: one it has not loaded is
  // not counted. A copy shown over its file is the picture on screen, as the
  // card for that version is drawn from it.
  const picturePath = isVersionOver ? version : activeFile?.hostPath;
  const pictureChat =
    picturePath !== undefined &&
    getFileType({ filename: shownName(picturePath) }) === "image"
      ? versionsOf
      : undefined;
  const chatPictures = useChatPictures(pictureChat);
  const pictureAt =
    picturePath === undefined ? -1 : chatPictures.indexOf(picturePath);
  const stepTo = (index: number) => {
    const hostPath = chatPictures[index];
    return hostPath === undefined
      ? {}
      : {
          step: () => {
            showFile(hostPath, { replace: true });
          },
        };
  };
  const before = stepTo(pictureAt - 1);
  const after = stepTo(pictureAt + 1);
  const pictureSteps: null | PictureSteps =
    pictureAt === -1 || chatPictures.length < 2
      ? null
      : {
          at: pictureAt + 1,
          count: chatPictures.length,
          ...(after.step ? { next: after.step } : {}),
          ...(before.step ? { previous: before.step } : {}),
        };
  const shownPicture =
    pictureAt !== -1 && isActiveTab && isShown ? picturePath : undefined;
  useEffect(() => {
    if (pictureChat === undefined || shownPicture === undefined) {
      return;
    }
    return showChatPicture(pictureChat, shownPicture);
  }, [pictureChat, shownPicture]);
  // A page's file is drawn as its page inside the viewer: a page of the
  // file tab's own, drawn in the tab (`drawnIn`) so no strip lists it, sent
  // to the file the tab shows and closed when the tab moves off a page's file
  // or goes. Shown only while this screen's tab is the one up and on screen:
  // a tab behind, or a pane put away, keeps its page parked rather than
  // drawn. Its reload and zoom go into the row the way a page tab's do; its
  // menu is the file's own.
  const drawnIn: DrawnIn = { tab: tabId };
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
          select: nameOnDisk(marked),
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
    followFile: moveHosted,
    release: releaseHosted,
    setSlot,
    tabId: hostedTabId,
    targetId: hostedTarget,
  } = useHostedPage({
    drawnIn,
    host: {
      chrome: {
        fieldInto: rowField,
        into: null,
        reloadInto: rowReload,
      },
      isActive: isActiveTab && isShown,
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
    if (!pageSlot || hostedTarget === undefined) {
      return;
    }
    return setHomeFocus(pageSlot, {
      focus: () => {
        takeKeyboardOnArrival(hostedTarget);
      },
      holds: () => pageHoldingKeyboard() === hostedTarget,
    });
  }, [pageSlot, hostedTarget]);
  // A link the page follows moves the tab: to another file, which the tab
  // shows in this one's place while the step stays in the page's own
  // history (which back walks first), or off the computer, where the tab
  // becomes the page at that address and back returns here. A step past
  // either end of the page's history is the tab's own: in a group, by the
  // rule its row's arrows take, so a press there never goes where they can't.
  useHostedPageNavigation(
    hostedTarget,
    hostedFile === undefined ? undefined : fileUrlOf(hostedFile),
    drawnIn,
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
      if (hostedTabId === undefined || !groupTab) {
        return;
      }
      // The page goes on as the tab's, so leaving this screen must not
      // close it with the rest of the pages drawn here.
      releaseHosted(hostedTabId);
      changeTabs("pageTakesOver", {
        page: hostedTabId,
        tab: groupTab.id,
        url: step.url,
      });
    },
  );
  // The page answers print, reload and zoom for its side, as a page tab does.
  useEffect(() => {
    if (!pageSlot || hostedTarget === undefined) {
      return;
    }
    return answerForPage(() => pageSlot, hostedTarget);
  }, [pageSlot, hostedTarget]);
  // A PDF or picture answers Print for its side, printed from the file on
  // disk rather than from what the viewer drew.
  const printablePath =
    activeFile !== undefined && isPrintableFile(activeFile.hostPath)
      ? activeFile.hostPath
      : undefined;
  useEffect(() => {
    if (!layout || printablePath === undefined) {
      return;
    }
    return answerCommands({
      answers: {
        printPage: () => {
          void printFile(printablePath);
        },
      },
      element: () => layout,
    });
  }, [layout, printablePath]);
  // How the agent reaches the file, when a granted folder covers it: the one
  // thing the conversation is told about the file that the person is not.
  const activeMount = activeFile
    ? reachablePath(activeFile.hostPath, reach.data?.folders ?? {})
    : undefined;

  useTabSurface(
    "walked",
    activeFile || !folder
      ? null
      : { hostPath: folder.hostPath, walked: folder.walked },
  );
  useTabSurface(
    "view",
    activeFile
      ? {
          file: {
            ...(activeMount === undefined ? {} : { mount: activeMount }),
            name: activeFile.name,
            path: activeFile.hostPath,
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
  const finderFolder = activeFile || groupTab ? null : folder;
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
  // Main is asked first whether it knows where the file went.
  // Asked as the file opens and again whenever its watch says it went or
  // came back, so it shows again once it is back. A file the system
  // refuses, or the app's own data the channel forbids, stays the same way,
  // saying whose refusal it is in place of the viewer (with the ways past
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
    setMissing(gone);
  });
  // The one thing outside the app that moves a tab: the very file it shows,
  // moved or renamed, which it goes on showing at its new path.
  const fileMoved = useEffectEvent((from: string, moved: string) => {
    moveHosted({ from, to: moved });
    go({ file: moved, select: selectOf(moved), type: "fileMoved" });
  });
  // A version shown over the file whose copy has gone since, as a chat keeps
  // only so many, leaves the file showing.
  const isVersionGone = useWatchedFileGone(isVersionOver ? version : undefined);
  const versionGone = useEffectEvent(() => {
    if (file === undefined) {
      return;
    }
    toast.error("Couldn’t find that version", {
      line: fileLine({ path: file }),
    });
    showFile(file, { replace: true });
  });
  useEffect(() => {
    if (!isVersionOver) {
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
        void rpcClient.files.movedTo
          .call({ path: file }, { signal: controller.signal })
          .catch(() => {
            // The tab says it can't find the file, which is what is known.
            return null;
          })
          .then((moved) => {
            if (controller.signal.aborted) {
              return;
            }
            if (moved === null) {
              fileGone(file);
            } else {
              fileMoved(file, moved);
            }
          });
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
  const isRefused = activeFile && refused?.file === activeFile.hostPath;
  // A file in iCloud Drive that isn't here yet says so in its viewer, in
  // place of Can't find, and the tab goes on watching for it.
  const iCloudWait = useICloudFileWait({
    hostPath: isRefused ? undefined : activeFile?.hostPath,
    isMissing,
  });
  const download = useCloudDownload(activeFile?.hostPath);
  const showFolderOfFile = (hostPath: string) => {
    void nearestFolderThere(folderOf(hostPath)).then((there) => {
      router.history.push(folderHref(there));
    });
  };
  const arrival =
    activeFile && iCloudWait.stage
      ? {
          hostPath: activeFile.hostPath,
          onShowFolder: () => {
            showFolderOfFile(activeFile.hostPath);
          },
          onTryAgain: () => {
            iCloudWait.tryAgain();
            setAskedAgain((count) => count + 1);
          },
          percent: download?.percent,
          service: iCloudWait.service,
          size: download?.size,
          stage: iCloudWait.stage,
        }
      : undefined;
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
    ) : isMissing && arrival === undefined ? (
      <NotFound
        hostPath={activeFile.hostPath}
        kind="file"
        onShowFolder={() => {
          showFolderOfFile(activeFile.hostPath);
        }}
        onTryAgain={() => {
          setAskedAgain((count) => count + 1);
        }}
      />
    ) : null;
  const fileInfo = useFileInfo({
    belowRow: activeFile === undefined,
    element: layout,
    file: activeFile?.hostPath,
    folder:
      folder?.hostPath && folder.hostPath !== RECENTS_ROOT
        ? folder.hostPath
        : undefined,
  });
  // Watched, so the viewer shows the file as it is rather than as it was
  // opened: a write lands in the open tab. One moved by another program is
  // gone from its path for a moment before it is found at the new one, and
  // its viewer stays up through that, at its place in the file.
  const activeFileUrl = useWatchedFileUrl(activeFile?.hostPath, {
    keepWhileGone: true,
  });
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
          <PictureStepsContext value={isUnder ? null : pictureSteps}>
            <FileViewer
              actionsInto={null}
              className={FULL_BLEED}
              editable={false}
              file={{
                filename: shownName(copy),
                hostPath: copy,
                url: getComputerFileUrl({ hostPath: copy, version: KEPT_COPY }),
              }}
            />
          </PictureStepsContext>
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

  const pageSlotRef = (element: HTMLDivElement | null) => {
    setSlot(element);
    setPageSlot(element);
  };
  // The page's file drawn into the slot the viewer gives it.
  const pageInSlot = isMarkUnread
    ? { page: <div className="h-full" /> }
    : hostedFile === undefined
      ? {}
      : {
          ...(hostedTarget === undefined
            ? {}
            : { pageMenu: <PageMenuItems targetId={hostedTarget} /> }),
          page: (
            <div
              className="relative h-full"
              data-keyboard-home="2"
              // The page a side's chords mean (`pageOfSide`).
              {...(hostedTarget === undefined
                ? {}
                : { "data-hosted-page-tab": hostedTarget })}
              ref={pageSlotRef}
            />
          ),
        };

  // Steady, so the folder is not drawn again each time this screen is.
  const folderHandlers = useSteadyCallbacks({
    go,
    onFolderChange,
    onInfoSelection: fileInfo.props.onInfoSelection,
    onInfoShow: fileInfo.props.onInfoShow,
    onOpenFile: openFile,
    onQuickLook: quickLook.props.onQuickLook,
    onQuickLookFollow: quickLook.props.onQuickLookFollow,
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="relative min-h-0 flex-1"
        // Escape puts the info card away when nothing in the tab answered it
        // first: a field being typed in, or a menu or Quick Look, which sit
        // outside this element.
        onKeyDown={(event) => {
          fileInfo.closeOnEscape(event.nativeEvent);
        }}
        ref={setLayout}
      >
        {activeFile ? (
          viewerFile && (
            // Where the file sits on the Mac is the row above, which every
            // tab wears, so the viewer is the whole of the tab.
            <LinkSurface base={folderOf(activeFile.hostPath)}>
              <div className="contents" inert={isVersionOver}>
                {refusedView ?? (
                  <PictureStepsContext
                    value={isVersionOver ? null : pictureSteps}
                  >
                    <FileViewer
                      // Nothing to act on while no file is at the path.
                      actionsInto={isVersionOver || isMissing ? null : rowMenu}
                      arrival={arrival}
                      // A tab opened behind waits to be looked at.
                      autoPlay={isActiveTab}
                      className={FULL_BLEED}
                      editable
                      file={viewerFile}
                      keyboardHome
                      // One viewer for as long as the file is open, so an
                      // editor goes on as it was when the file is renamed or
                      // moved.
                      key={opened}
                      {...(page === undefined ? {} : { atPage: page })}
                      {...(time === undefined ? {} : { atTime: time })}
                      onInfo={fileInfo.openOnFile}
                      {...pageInSlot}
                      {...(source
                        ? {
                            // The tab turns back into the page, the way it
                            // arrives at a page's file from anywhere.
                            onLeaveSource: () => {
                              router.history.push(
                                fileHref(activeFile.hostPath),
                              );
                            },
                          }
                        : {})}
                    />
                  </PictureStepsContext>
                )}
              </div>
              {versionOver}
            </LinkSurface>
          )
        ) : (
          <ComputerPage
            arrivals={arrivals}
            go={folderHandlers.go}
            onFolderChange={folderHandlers.onFolderChange}
            onInfoSelection={folderHandlers.onInfoSelection}
            onInfoShow={folderHandlers.onInfoShow}
            onOpenFile={folderHandlers.onOpenFile}
            onQuickLook={folderHandlers.onQuickLook}
            onQuickLookFollow={folderHandlers.onQuickLookFollow}
            path={path}
            query={query}
            quickLookOpen={quickLook.props.quickLookOpen}
            root={root}
            select={select}
            toolsInRow
            view={view}
          />
        )}
        {activeFile && (
          <AskTray path={activeFile.hostPath} tabId={groupTab?.id} />
        )}
        {fileInfo.card}
      </div>
      {quickLook.dialog}
    </div>
  );
}

/**
 * The answer to asking for a file's first byte, which says whether the file
 * is there and the app may read it. Nothing when the channel is not up or the
 * request was cut off, which says nothing about the file.
 */
async function firstByteOf(hostPath: string, signal: AbortSignal) {
  try {
    return await fetch(getComputerFileAddress(hostPath), {
      headers: { Range: "bytes=0-0" },
      signal,
    });
  } catch {
    return null;
  }
}
