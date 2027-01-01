import { isDeveloperMode } from "@/electron-main/stores/workspace/preferences";
import { MENU_LINK_CHANNEL, MENU_LISTEN_CHANNEL } from "@/shared/constants";
import {
  copiedLinkOf,
  type LinkMenuRowId,
  linkKindOf,
  linkMenuRows,
  type MenuLinkRow,
} from "@/shared/link-menu";
import {
  type BrowserWindow,
  clipboard,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
} from "electron";
import contextMenu from "electron-context-menu";

import { saveContextMenuMediaAs } from "./context-menu-download";
import { withDefaultBrowserNamed } from "./default-browser";

/** How long what a page offered waits for the menu its right click raises; past it, a right click the page answered itself left them behind. */
const PAGE_ROWS_MS = 2000;

/** A row as the page sent it, checked, since anything can arrive over IPC. */
function isMenuLinkRow(value: unknown): value is MenuLinkRow {
  return (
    typeof value === "object" &&
    value !== null &&
    (("separator" in value && value.separator === true) ||
      ("id" in value &&
        typeof value.id === "string" &&
        "label" in value &&
        typeof value.label === "string"))
  );
}

export function createContextMenu({
  browserWindow,
  onLinkRow,
  onListen,
}: {
  browserWindow: BrowserWindow;
  /**
   * Hands a picked row back to the page that offered it, for a window whose
   * surfaces keep links in the app. The menu raised over a link at all is the
   * one over text being edited, a Shift-right-click, or a link no surface
   * answers for: everywhere else the page answers the right click with a menu
   * of its own.
   */
  onLinkRow?: (id: LinkMenuRowId) => void;
  /** Reads a reply aloud from the words the menu was raised over. */
  onListen?: () => void;
}) {
  // Whether this right click offers Select All, set by `shouldShowMenu`.
  let showSelectAll = false;
  // The rows the page said the link under this right click has, sent as the
  // click went down (`MENU_LINK_CHANNEL`), and taken by the menu it raises.
  // A surface that names none, a Shift-right-click past every surface
  // included, leaves the menu with no rows that open the link.
  let linkRows: { at: number; rows: MenuLinkRow[] } | undefined;
  if (onLinkRow) {
    browserWindow.webContents.ipc.on(
      MENU_LINK_CHANNEL,
      (_event, rows: unknown) => {
        linkRows = Array.isArray(rows)
          ? { at: Date.now(), rows: rows.filter(isMenuLinkRow) }
          : undefined;
      },
    );
  }
  // When the page last said a right click was over a reply's words.
  let overReplyAt = 0;
  if (onListen) {
    browserWindow.webContents.ipc.on(MENU_LISTEN_CHANNEL, () => {
      overReplyAt = Date.now();
    });
  }
  const takeListen = () => {
    const isOverReply = Date.now() - overReplyAt < PAGE_ROWS_MS;
    overReplyAt = 0;
    return isOverReply;
  };
  const takeLinkRows = () => {
    const taken = linkRows;
    linkRows = undefined;
    return taken && Date.now() - taken.at < PAGE_ROWS_MS ? taken.rows : [];
  };
  // Keep the library's native default template (spellcheck suggestions, Learn
  // Spelling, Look Up, cut/copy/paste, image/link/video actions) and shape it
  // with flags + append/prepend instead of replacing it with a custom `menu`.
  // A full override has to re-implement every default and silently loses native
  // items as the template evolves, which is how right-click spellcheck went
  // missing.
  return contextMenu({
    append: (defaultActions) => {
      if (!isDeveloperMode()) {
        return [];
      }
      return [defaultActions.inspect()];
    },
    // The rows the page offered for the link, Copy Link among them; with
    // none, Copy Link alone for a link that leads somewhere outside the app
    // (`isCopyableLink`).
    prepend: (_defaultActions, parameters) => {
      const taken = takeLinkRows();
      const rows = parameters.linkURL ? taken : [];
      const listens = takeListen() && !parameters.linkURL;
      return [
        ...(listens
          ? [
              { click: () => onListen?.(), label: "Listen from Here" },
              { type: "separator" as const },
            ]
          : []),
        ...withDefaultBrowserNamed(rows).map((row) =>
          "separator" in row
            ? { type: "separator" as const }
            : {
                click: () => {
                  onLinkRow?.(row.id);
                },
                label: row.label,
              },
        ),
        ...(rows.length > 0 ? [{ type: "separator" as const }] : []),
        ...(rows.length === 0 && isCopyableLink(parameters)
          ? [copyLinkItem(parameters.linkURL)]
          : []),
        ...getSaveMediaAsItems({ browserWindow, parameters }),
      ];
    },
    // Copy Link is conditional, so suppress the template's unconditional one
    // and supply it from `prepend`.
    showCopyLink: false,
    // Provided via `append` so the developer-mode check runs per right-click.
    showInspectElement: false,
    // The library discards these downloads' promises, but canceling a native
    // save dialog rejects one. `prepend` supplies cancel-aware equivalents.
    showSaveImageAs: false,
    showSaveVideoAs: false,
    // Opening the external browser from a desktop text field is out of place.
    showSearchWithGoogle: false,
    // Off by default on macOS; offered over a field or a selection, where there
    // is something to select. Over the window's chrome it would be a menu of
    // its own that selects the focused field's text. The library reads the
    // flag on each right click, after `shouldShowMenu`.
    get showSelectAll() {
      return showSelectAll;
    },
    shouldShowMenu: (_event, parameters) => {
      showSelectAll =
        parameters.isEditable || parameters.selectionText.length > 0;
      return true;
    },
    window: browserWindow,
  });
}

/**
 * The Copy row of a link no surface offered rows for, worded as every link
 * menu words it (`linkMenuRows`): Copy Email Address for a mail link, which
 * copies the address alone.
 */
function copyLinkItem(linkURL: string): MenuItemConstructorOptions {
  const copy = linkMenuRows(linkKindOf(linkURL), {
    bookmarks: false,
    downloads: false,
    hasSplits: false,
    hasTabs: false,
    opensHere: false,
    opensOutside: false,
  }).find((row) => row.id === "copy");
  return {
    click: () => {
      void clipboard.writeText(copiedLinkOf(linkURL));
    },
    label: copy?.label ?? "Copy Link",
  };
}

function getSaveMediaAsItems({
  browserWindow,
  parameters,
}: {
  browserWindow: BrowserWindow;
  parameters: ContextMenuParams;
}) {
  if (parameters.mediaType !== "image" && parameters.mediaType !== "video") {
    return [];
  }
  return [
    {
      click: () => {
        void saveContextMenuMediaAs({
          browserWindow,
          url: parameters.srcURL,
        });
      },
      label:
        parameters.mediaType === "image" ? "Save Image As…" : "Save Video As…",
    },
  ];
}

/**
 * Whether a link's URL is worth putting on the clipboard. Two kinds aren't:
 * a `file://` link is a local path an agent emitted in markdown, and a link to
 * an in-app route is a bare pathname the browser resolves against the renderer
 * document, so it comes back as a dev-server URL or a nonexistent
 * `<scheme>://app/skills/foo`. Both share the page's origin; anything genuinely
 * external doesn't.
 */
function isCopyableLink({
  linkURL,
  pageURL,
}: {
  linkURL: string;
  pageURL: string;
}) {
  if (!linkURL || linkURL.startsWith("file://")) {
    return false;
  }
  try {
    return new URL(linkURL).origin !== new URL(pageURL).origin;
  } catch {
    return false;
  }
}
