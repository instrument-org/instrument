import {
  destinationsOf,
  type OpenDestination,
  openClickGestures,
  type RowRuns,
  useBookmarkRow,
  useFileRowRuns,
  useGesturesFor,
  useShowOpenMenu,
  useWindowPlaces,
} from "@/client/hooks/use-open-target";
import { fileAddressOf } from "@/shared/bookmark-address";
import { fileHref, folderHref } from "@/shared/computer-href";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import { fileRowWords } from "@/client/lib/show-in-files";
import { type ReactNode, useContext } from "react";

import { clickOpensOfTarget, clickPlaceOf } from "@/shared/window/beside-chat";
import { WindowContext } from "./context";
import { useGroupTab } from "./group-tab";
import { askedFromTab, type OpenAsk } from "./open-ask";
import { segmentsOf } from "@/shared/window/host-path";
import { type LinkTarget, linkTargetOf } from "./link-address";
import { setMenuLink } from "./menu-link";

type Gesture = "inFront" | "menu" | "newTab" | "open";

type LinkedFile = Extract<LinkTarget, { kind: "file" }>;

/**
 * Keeps every plain link drawn inside it in the app: an anchor no component
 * answered for itself (a link in a Markdown file's editor, one in rendered
 * HTML) opens where the surface opens things rather than leaving the window
 * for the OS browser. A click opens in place, a middle, Cmd- or Shift-click
 * opens a tab of the window's own (`openClickGestures`), and a right click
 * offers the link's rows from the list every link menu reads
 * (`linkMenuRows`).
 *
 * Inside text being edited a plain click places the caret, and the window's
 * native menu is the one a right click raises there, with the same rows
 * ahead of the editor's own; only the new-tab gestures are taken.
 *
 * `base` is the folder of the document the links are written in, for the
 * relative ones. A file opens in its own tab. Drawn in a group's tab, a
 * link's tab of its own is asked from that tab, so it lands on its side.
 */
export function LinkSurface({
  base,
  children,
}: {
  base?: string;
  children: ReactNode;
}) {
  const gesturesFor = useGesturesFor();
  const showOpenMenu = useShowOpenMenu();
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const fileRowRuns = useFileRowRuns();
  // Absent while the window is still coming up, where a link has nowhere in
  // the window to open and the page's own answer stands.
  const appWindow = useContext(WindowContext);
  const drawnIn = useGroupTab()?.id;
  const showFile = (file: LinkedFile, options?: OpenAsk) => {
    appWindow?.openScreen(
      file.isFolder ? folderHref(file.path) : fileHref(file.path),
      options && drawnIn !== undefined
        ? askedFromTab(options, drawnIn)
        : options,
    );
  };
  /**
   * A link to a file's rows, as every link to a file has them
   * (`FILE_SURFACES.link`): a link's wording, the file's path to copy, and
   * Preview, Info, Show in Files, the system's file manager and Share where
   * it is, named by the link's words.
   */
  const fileDestinations = (
    file: LinkedFile,
    named: string | undefined,
  ): OpenDestination[] => {
    const runs: RowRuns = {
      ...fileRowRuns(() => file.path, file.isFolder ? "folder" : "file"),
      ...Object.fromEntries(
        [
          {
            id: "open" as const,
            run: () => {
              showFile(file);
            },
          },
          ...placesOf(
            (options) => {
              showFile(file, options);
            },
            { isLink: true },
          ),
          bookmarkRow(
            async () => ({
              title: named ?? segmentsOf(file.path).at(-1) ?? file.path,
              url: fileAddressOf(file.path, { isFolder: file.isFolder }),
            }),
            { isLink: true },
          ),
        ].map((row) => [row.id, row]),
      ),
    };
    return destinationsOf(
      linkMenuRows(
        "file",
        {
          ...FILE_SURFACES.link,
          info: runs.info !== undefined,
          previews: runs.preview !== undefined,
          shares: runs.share !== undefined,
          showsInFileManager: runs.showInFileManager !== undefined,
        },
        { noun: "link", words: fileRowWords() },
      ),
      runs,
    );
  };

  /** The link's rows, named by its words, as its menu offers them. */
  const rowsOf = (target: LinkTarget, named: string | undefined) => {
    if (target.kind === "none" || target.kind === "stay") {
      return [];
    }
    if (target.kind === "file") {
      return fileDestinations(target, named);
    }
    // With Open Link first, as a page's own menu has it: a click here
    // opens in place.
    return gesturesFor(
      target.kind === "page"
        ? { kind: "page", url: target.url }
        : { href: target.href, kind: "screen" },
      {
        addReferral: false,
        isLink: true,
        ...(named === undefined ? {} : { title: named }),
      },
    ).destinations;
  };

  /**
   * The rows of a link in text being edited, Open Link placed as a plain
   * click in the editor is (`CLICK_PLACES.editor`): in a new tab right after
   * the editor's, in front, so the editor keeps its tab.
   */
  const editingRowsOf = (target: LinkTarget, rows: OpenDestination[]) => {
    if (target.kind === "none" || target.kind === "stay") {
      return rows;
    }
    const newTab = rows.find((row) => row.id === "openNewTab");
    const opens = clickOpensOfTarget(
      target.kind === "file" ? { kind: "path", path: target.path } : target,
    );
    if (newTab === undefined || clickPlaceOf("editor", opens) !== "newTab") {
      return rows;
    }
    return rows.map((row) =>
      row.id === "open" ? { ...row, run: newTab.run } : row,
    );
  };

  const follow = (target: LinkTarget, gesture: Gesture) => {
    if (target.kind === "none" || target.kind === "stay") {
      return;
    }
    if (target.kind === "file") {
      showFile(
        target,
        gesture === "inFront"
          ? { gesture: "newTab" }
          : gesture === "newTab"
            ? { gesture: "background" }
            : undefined,
      );
      return;
    }
    const gestures = gesturesFor(
      target.kind === "page"
        ? { kind: "page", url: target.url }
        : { href: target.href, kind: "screen" },
      { addReferral: false, isLink: true },
    );
    (gesture === "inFront"
      ? gestures.inFront
      : gesture === "newTab"
        ? gestures.separate
        : gestures.primary
    )?.run();
  };

  const answer = (event: React.MouseEvent, gesture: Gesture) => {
    if (
      !appWindow ||
      event.defaultPrevented ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const anchor = event.target.closest("a[href]");
    if (!anchor) {
      return;
    }
    const target = linkTargetOf(
      anchor.getAttribute("href") ?? "",
      base === undefined ? {} : { base },
    );
    const isEditing = anchor.closest("[contenteditable=true]") !== null;
    if (gesture === "menu") {
      const rows = rowsOf(target, anchor.textContent.trim() || undefined);
      if (rows.length === 0) {
        // Left to a surface around this one, which may know the folder a
        // relative link is read against, or to the page.
        return;
      }
      if (isEditing) {
        // The editor's menu is the native one, which offers the link's rows
        // and hands the pick back here.
        setMenuLink(editingRowsOf(target, rows));
      } else {
        event.preventDefault();
        showOpenMenu(event, rows);
      }
      return;
    }
    if (isEditing && gesture !== "newTab" && gesture !== "inFront") {
      return;
    }
    if (target.kind === "stay") {
      // A place in this document: a click goes there, and a new tab or
      // window has nothing to open, so the browser's own is refused rather
      // than opening the app's page in the system browser.
      if (gesture !== "open") {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    follow(target, gesture);
  };

  const clicksOf = (event: React.MouseEvent) =>
    openClickGestures({
      open: () => {
        answer(event, "open");
      },
      openInFront: () => {
        answer(event, "inFront");
      },
      openInNewTab: () => {
        answer(event, "newTab");
      },
    });

  return (
    <div
      className="contents"
      onAuxClick={(event) => {
        // Refused only where a link answers it (`answer`), and left to the
        // page everywhere else.
        clicksOf(event).onAuxClick({
          altKey: event.altKey,
          button: event.button,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          preventDefault: () => {},
          shiftKey: event.shiftKey,
        });
      }}
      onClick={(event) => {
        clicksOf(event).onClick(event);
      }}
      onContextMenu={(event) => {
        answer(event, "menu");
      }}
    >
      {children}
    </div>
  );
}
