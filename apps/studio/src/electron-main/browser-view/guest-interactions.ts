import {
  getWorkspacePreferences,
  isDeveloperMode,
} from "@/electron-main/stores/workspace/preferences";
import {
  copiedLinkOf,
  type LinkMenuRowId,
  linkKindOf,
  linkMenuRows,
} from "@/shared/link-menu";
import { type PagePress } from "@/shared/page-spot";
import { SEARCH_ENGINES } from "@/shared/search-engines";
import { linkToHighlight } from "@/shared/text-fragment";
import {
  BrowserWindow,
  clipboard,
  type ContextMenuParams,
  Menu,
  MenuItem,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { noop } from "radashi";

import { printPage } from "@/electron-main/lib/print-file";

import { hostOfGuest } from "./guest-registry";
import {
  downloadFromPage,
  type MenuDownloadRequest,
  saveAsFromPage,
  saveVideoFrameFromPage,
} from "./downloads";
import { log } from "./log";
import { savePageWithDialog } from "./save-page";
import { isFileUrl, isHttpUrl, pageAddressOfLink } from "./window-open-policy";

/**
 * A place of the window's own a link opens in from the page's menu: a tab
 * after the page's, the other side of the page's tab group, the first tab of
 * a new tab group, or of a new window.
 */
type GuestLinkPlace = "group" | "split" | "tab" | "window";

/**
 * Where a link in the guest can go besides the guest itself: a place of the
 * window's own, for a window that has tabs, and the checks a link must pass
 * to be followed from this page.
 */
export interface GuestLinkPlaces {
  /** Keeps the address as a bookmark, named by the link's text; absent where the window has none. */
  bookmark?: (url: string, title: string) => void;
  /** Opens a comment where a local page was pressed; absent where the window has none. */
  comment?: (press: PagePress) => void;
  /** Whether this page may send a tab to the address: see `mayPageNavigateTo`. */
  mayOpen: (url: string) => boolean;
  /** Opens a link into the app (`instrument://`) in the page's own tab (`here`) or a place of the window's own; absent where the window has none. */
  openApp?: (url: string, place: GuestLinkPlace | "here") => void;
  /** Opens the address in a place of the window's own; absent where the window has none. */
  openIn?: (url: string, place: GuestLinkPlace) => void;
  /** Asks the window to step the tab the page is in, which runs into the page's own history first. */
  step: (direction: "back" | "forward") => void;
}

/** What extensions add to a page's menu (`chrome.contextMenus`), read through the extensions once they run (`setExtensionMenuItems`). */
let extensionMenuItems: (
  guest: WebContents,
  params: ContextMenuParams,
) => MenuItem[] = () => [];

/** Sets where a page's menu reads what extensions add to it, when extensions start. */
export function setExtensionMenuItems(read: typeof extensionMenuItems): void {
  extensionMenuItems = read;
}

/** Wire user input the agent-browser guest needs to be usable directly: the
 * mouse's thumb buttons and a right-click context menu. */
export function attachGuestInteractions(
  guest: WebContents,
  places: GuestLinkPlaces,
) {
  handThumbsToWindow(guest, places);
  guest.on("context-menu", (_event, params) => {
    const menu = Menu.buildFromTemplate(
      contextMenuTemplate(guest, params, places),
    );
    // What extensions add (`chrome.contextMenus`) follows the page's own
    // items and comes before Inspect, as in Chrome's menu.
    const extensionItems = extensionMenuItems(guest, params);
    if (extensionItems.length > 0 && menu.items.length > 0) {
      menu.append(new MenuItem({ type: "separator" }));
    }
    for (const item of [
      ...extensionItems,
      ...developerItems(guest, params).map((options) => new MenuItem(options)),
    ]) {
      menu.append(item);
    }
    menu.popup();
  });
}

/**
 * On a Mac the thumb buttons reach a page as mouse events, and Chromium steps
 * the guest's own history on the release unless the page consumes it; the
 * window decides instead, since back from a page's first entry is the tab's
 * back. Taken here, before any frame of the page sees the press, so a press
 * over a frame from another site (a video player a search result embeds)
 * steps the tab as one over the page itself does. Elsewhere the buttons
 * arrive through the main process as the window's app-command.
 */
function handThumbsToWindow(guest: WebContents, places: GuestLinkPlaces) {
  if (process.platform !== "darwin") {
    return;
  }
  guest.on("before-mouse-event", (event, mouse) => {
    // Electron's types list only the three main buttons; at runtime a thumb
    // press names its own.
    const button: string | undefined = mouse.button;
    if (button !== "back" && button !== "forward") {
      return;
    }
    event.preventDefault();
    if (mouse.type === "mouseUp") {
      places.step(button);
    }
  });
}

function contextMenuTemplate(
  guest: WebContents,
  params: ContextMenuParams,
  places: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  const { editFlags } = params;
  const media = mediaItems(guest, params, places);
  const hasText = params.isEditable || params.selectionText !== "";
  const items: MenuItemConstructorOptions[] = [
    ...spellingItems(guest, params),
    ...lookUpItems(guest, params),
  ];

  // Back, Forward and Reload are about the page, so they are offered over
  // the page itself and not over a link, a picture or text, as a browser
  // offers them, with what Chrome has under them for a tab's page.
  if (!params.linkURL && media.length === 0 && !hasText) {
    items.push(
      {
        click: () => {
          places.step("back");
        },
        enabled: guest.navigationHistory.canGoBack(),
        label: "Back",
      },
      {
        click: () => {
          places.step("forward");
        },
        enabled: guest.navigationHistory.canGoForward(),
        label: "Forward",
      },
      {
        click: () => {
          guest.reload();
        },
        label: "Reload",
      },
      ...tabPageItems(guest, params, places),
    );
  }

  if (params.linkURL) {
    items.push(...linkItems(guest, params, places), { type: "separator" });
  }

  items.push(...media);

  if (hasText) {
    if (params.isEditable) {
      items.push(
        { enabled: editFlags.canUndo, label: "Undo", role: "undo" },
        { enabled: editFlags.canRedo, label: "Redo", role: "redo" },
        { type: "separator" },
      );
    }
    items.push(
      { enabled: editFlags.canCut, label: "Cut", role: "cut" },
      { enabled: editFlags.canCopy, label: "Copy", role: "copy" },
      ...highlightLinkItems(params),
      ...searchItems(params, places),
      { enabled: editFlags.canPaste, label: "Paste", role: "paste" },
      ...(params.isEditable
        ? [
            {
              enabled: editFlags.canPaste,
              label: "Paste and Match Style",
              role: "pasteAndMatchStyle" as const,
            },
          ]
        : []),
      { type: "separator" },
      { label: "Select All", role: "selectAll" },
    );
  }

  return [...items, ...commentItems(params, places)];
}

/**
 * Comment… on a page of the person's own, a local file, which Instrument can
 * change. The page's menu is the only way in and the page is not read until
 * the row is picked, so using the page is never taken for commenting on it,
 * and a page that answers a right-click itself shows its own menu alone.
 */
function commentItems(
  { pageURL, selectionText, x, y }: ContextMenuParams,
  { comment }: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  if (comment === undefined || !isFileUrl(pageURL)) {
    return [];
  }
  return [
    { type: "separator" },
    {
      click: () => {
        comment({ selectionText, x, y });
      },
      label: "Comment…",
    },
  ];
}

/** Inspect Element at the menu's foot, in developer mode. */
function developerItems(
  guest: WebContents,
  params: ContextMenuParams,
): MenuItemConstructorOptions[] {
  if (!isDeveloperMode()) {
    return [];
  }
  return [
    { type: "separator" },
    {
      click: () => {
        guest.inspectElement(params.x, params.y);
      },
      label: "Inspect Element",
    },
  ];
}

/**
 * Save As…, Print… and View Page Source under Reload, as Chrome has them over
 * a page. Only in a tab, as a window a page opened keeps its menu to the
 * page's own steps and has no tab for the source to open in. The source of a
 * file is not offered, as a typed `view-source:` address is not
 * (`typedAddress`).
 */
function tabPageItems(
  guest: WebContents,
  { pageURL }: ContextMenuParams,
  { openIn }: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  if (openIn === undefined) {
    return [];
  }
  return [
    { type: "separator" },
    {
      click: () => {
        const host = hostOfGuest(guest);
        void savePageWithDialog(
          guest,
          host ? BrowserWindow.fromWebContents(host) : null,
        );
      },
      label: "Save As…",
    },
    {
      click: () => {
        printPage(guest).catch((error: unknown) => {
          log.warn("Couldn’t print the page", error);
        });
      },
      label: "Print…",
    },
    ...(isHttpUrl(pageURL)
      ? [
          { type: "separator" as const },
          {
            click: () => {
              openIn(`view-source:${pageURL}`, "tab");
            },
            label: "View Page Source",
          },
        ]
      : []),
  ];
}

/** The longest selection a row quotes, as Chrome cuts it. */
const QUOTED_SELECTION_LENGTH = 50;

/** Selected text as a row quotes it: on one line, cut short with an ellipsis. */
function quotedSelection(text: string) {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > QUOTED_SELECTION_LENGTH
    ? `${line.slice(0, QUOTED_SELECTION_LENGTH).trimEnd()}…`
    : line;
}

/** Look Up “…” at the top of the menu over selected text on a Mac, as every Mac app has it. */
function lookUpItems(
  guest: WebContents,
  { selectionText }: ContextMenuParams,
): MenuItemConstructorOptions[] {
  const quoted = quotedSelection(selectionText);
  if (process.platform !== "darwin" || quoted === "") {
    return [];
  }
  return [
    {
      click: () => {
        guest.showDefinitionForSelection();
      },
      label: `Look Up “${quoted}”`,
    },
    { type: "separator" },
  ];
}

/**
 * Search <engine> for “…” over selected text, Chrome's row, with the engine
 * the person chose, in a tab after the page's. Not over a misspelled word,
 * whose fixes are at the top, as Chrome leaves it out there.
 */
function searchItems(
  { misspelledWord, selectionText }: ContextMenuParams,
  { openIn }: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  const words = selectionText.trim();
  if (openIn === undefined || words === "" || misspelledWord) {
    return [];
  }
  const engine = SEARCH_ENGINES[getWorkspacePreferences().get("searchEngine")];
  return [
    {
      click: () => {
        openIn(engine.results + encodeURIComponent(words), "tab");
      },
      label: `Search ${engine.name} for “${quotedSelection(words)}”`,
    },
  ];
}

/**
 * Copy Link to Highlight over text selected on a web page, as Chrome offers
 * it: the page's address naming the selection (`linkToHighlight`), which
 * opens scrolled to it with it highlighted. Not over a field, whose text the
 * page does not show as such, nor in a frame, which the page's address does
 * not open to.
 */
function highlightLinkItems({
  frameURL,
  isEditable,
  pageURL,
  selectionText,
}: ContextMenuParams): MenuItemConstructorOptions[] {
  const documentOf = (url: string) => url.replace(/#.*$/, "");
  const inMainFrame = !frameURL || documentOf(frameURL) === documentOf(pageURL);
  const link =
    !isEditable && inMainFrame && isHttpUrl(pageURL)
      ? linkToHighlight(pageURL, selectionText)
      : undefined;
  return link === undefined
    ? []
    : [
        {
          click: () => {
            void clipboard.writeText(link);
          },
          label: "Copy Link to Highlight",
        },
      ];
}

const PLACE_OF_ROW: Partial<Record<LinkMenuRowId, GuestLinkPlace>> = {
  openNewGroup: "group",
  openNewTab: "tab",
  openNewWindow: "window",
  openSplit: "split",
};

/**
 * The rows over a link, from the list every link menu reads (`linkMenuRows`).
 * "Open Link" is the manual path for a link the guest would otherwise
 * decline, and the only one for a link that opens no tab at all -- a
 * download target, a form-driven link. The guest opens what it can navigate
 * to: the web, and a file a local page links to. A link into the app opens
 * only from a page on this computer, through the window, and never from a
 * website.
 */
function linkItems(
  guest: WebContents,
  params: ContextMenuParams,
  places: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  const url = pageAddressOfLink(params.linkURL);
  const kind = linkKindOf(url);
  const { bookmark, openApp, openIn } = places;
  const mayOpen =
    kind === "app"
      ? isFileUrl(params.pageURL) && openApp !== undefined
      : isOpenable(url, places);
  const hasPlaces =
    mayOpen && (kind === "app" ? openApp : openIn) !== undefined;
  const rows = linkMenuRows(kind, {
    bookmarks: mayOpen && bookmark !== undefined,
    downloads: kind === "web",
    hasSplits: hasPlaces,
    hasTabs: hasPlaces,
    opensHere: mayOpen,
    opensOutside: false,
  });
  const run = (id: LinkMenuRowId) => {
    const place = PLACE_OF_ROW[id];
    if (place !== undefined) {
      if (kind === "app") {
        openApp?.(url, place);
      } else {
        openIn?.(url, place);
      }
      return;
    }
    switch (id) {
      case "open": {
        if (kind === "app") {
          openApp?.(url, "here");
        } else {
          void guest.loadURL(url).catch(noop);
        }
        return;
      }
      case "download": {
        downloadFromPage(guest, url, menuDownloadRequest(params, url));
        return;
      }
      case "downloadAs": {
        saveAsFromPage(guest, url, menuDownloadRequest(params, url));
        return;
      }
      case "bookmark": {
        bookmark?.(url, params.linkText.trim());
        return;
      }
      case "copy": {
        void clipboard.writeText(
          kind === "mail" ? copiedLinkOf(url) : params.linkURL,
        );
        return;
      }
      case "addToChat":
      case "copyItem":
      case "copyText":
      case "cut":
      case "duplicate":
      case "favorite":
      case "info":
      case "openBrowser":
      case "openNewGroup":
      case "openNewTab":
      case "openNewWindow":
      case "openSplit":
      case "openWith":
      case "preview":
      case "rename":
      case "saveAs":
      case "share":
      case "showInChat":
      case "showInFileManager":
      case "showInFiles":
      case "showPackageContents":
      case "trash": {
        return;
      }
    }
  };
  return rows.flatMap((row): MenuItemConstructorOptions[] => [
    ...(row.startsGroup ? [{ type: "separator" as const }] : []),
    {
      click: () => {
        run(row.id);
      },
      label: row.label,
    },
  ]);
}

// Whether the guest can show the address itself: the web, and a file a local
// page links to, where the page may send a tab.
function isOpenable(url: string, places: GuestLinkPlaces) {
  return (isHttpUrl(url) || isFileUrl(url)) && places.mayOpen(url);
}

// A misspelled word's replacements at the top of the menu, as a browser puts
// them, then the word added to the dictionary so it stops being marked.
function spellingItems(
  guest: WebContents,
  { dictionarySuggestions, misspelledWord }: ContextMenuParams,
): MenuItemConstructorOptions[] {
  if (!misspelledWord) {
    return [];
  }
  const suggestions: MenuItemConstructorOptions[] =
    dictionarySuggestions.length > 0
      ? dictionarySuggestions.map((suggestion) => ({
          click: () => {
            guest.replaceMisspelling(suggestion);
          },
          label: suggestion,
        }))
      : [{ enabled: false, label: "No Guesses Found" }];
  return [
    ...suggestions,
    { type: "separator" },
    {
      click: () => {
        guest.session.addWordToSpellCheckerDictionary(misspelledWord);
      },
      label: "Add to Dictionary",
    },
    { type: "separator" },
  ];
}

// What Chromium sends for an image it fetches (`ImageAcceptHeader`).
const IMAGE_ACCEPT =
  "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";

/**
 * The request a download from the page's menu sends, as Chrome's
 * `ExecSaveAs` and `ExecSaveLinkAs` make it: the frame's address as the
 * Referer, cut down by its referrer policy (`CreateReferrer`), an image's
 * Accept, and the link's `download` name. Electron's `downloadURL` sends no
 * Referer of its own, so a site that checks it (a hotlink guard, a signed
 * media address) would answer with an error page instead of the file.
 */
export function menuDownloadRequest(
  params: Pick<
    ContextMenuParams,
    "frameURL" | "pageURL" | "referrerPolicy" | "suggestedFilename"
  >,
  url: string,
  { image = false }: { image?: boolean } = {},
): MenuDownloadRequest {
  const referrer = referrerFor(
    url,
    params.frameURL || params.pageURL,
    params.referrerPolicy.policy,
  );
  return {
    headers: {
      ...(referrer === undefined ? {} : { Referer: referrer }),
      ...(image ? { Accept: IMAGE_ACCEPT } : {}),
    },
    suggestedFilename: params.suggestedFilename,
  };
}

// The Referer a request to `target` from a document at `from` carries under
// `policy`, as the Referrer Policy spec has it (Chromium's
// `Referrer::SanitizeForRequest`): none from a page that isn't on the web,
// never the address's fragment or credentials, and Chromium's default,
// strict-origin-when-cross-origin, for `default`.
function referrerFor(
  target: string,
  from: string,
  policy: ContextMenuParams["referrerPolicy"]["policy"],
): string | undefined {
  const source = URL.parse(from);
  const destination = URL.parse(target);
  if (
    !source ||
    !destination ||
    (source.protocol !== "https:" && source.protocol !== "http:")
  ) {
    return undefined;
  }
  source.hash = "";
  source.username = "";
  source.password = "";
  const full = source.href;
  const origin = `${source.origin}/`;
  const sameOrigin = source.origin === destination.origin;
  const downgrade =
    source.protocol === "https:" && destination.protocol !== "https:";
  switch (policy) {
    case "no-referrer": {
      return undefined;
    }
    case "unsafe-url": {
      return full;
    }
    case "origin": {
      return origin;
    }
    case "same-origin": {
      return sameOrigin ? full : undefined;
    }
    case "strict-origin": {
      return downgrade ? undefined : origin;
    }
    case "no-referrer-when-downgrade": {
      return downgrade ? undefined : full;
    }
    case "default":
    case "strict-origin-when-cross-origin": {
      return sameOrigin ? full : downgrade ? undefined : origin;
    }
  }
}

const MEDIA_NOUNS = { audio: "Audio", image: "Image", video: "Video" };

// What a browser offers over an image, a video or an audio player, in its
// order, below the items for a link the media sits in.
function mediaItems(
  guest: WebContents,
  params: ContextMenuParams,
  places: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
  const { hasImageContents, mediaFlags, mediaType, srcURL, x, y } = params;
  // A canvas, or a picture whose address is too long a `data:` one for the
  // menu to carry, has only its pixels, as Chrome's `AppendCanvasItems`
  // offers them.
  if (
    mediaType === "canvas" ||
    (mediaType === "image" && srcURL === "" && hasImageContents)
  ) {
    return drawnImageItems(guest, params);
  }
  if (
    !srcURL ||
    (mediaType !== "image" && mediaType !== "video" && mediaType !== "audio")
  ) {
    return [];
  }
  const noun = MEDIA_NOUNS[mediaType];
  const items: MenuItemConstructorOptions[] = [];
  const { openIn } = places;
  if (openIn && isOpenable(srcURL, places)) {
    items.push({
      click: () => {
        openIn(srcURL, "tab");
      },
      label: `Open ${noun} in New Tab`,
    });
  }
  // Chrome's order for a video: the frame's save before the video's, the
  // frame's copy before the address's.
  if (mediaType === "video") {
    items.push({
      click: () => {
        saveVideoFrameFromPage(guest, x, y);
      },
      label: "Save Video Frame As…",
    });
  }
  items.push({
    click: () => {
      saveAsFromPage(
        guest,
        srcURL,
        menuDownloadRequest(params, srcURL, { image: mediaType === "image" }),
      );
    },
    // A stream a page feeds the player piece by piece (a MediaSource
    // `blob:` address) has no file to save, so a browser dims the row.
    enabled: mediaFlags.canSave,
    label: `Save ${noun} As…`,
  });
  if (mediaType === "image") {
    items.push({
      click: () => {
        guest.copyImageAt(x, y);
      },
      enabled: hasImageContents,
      label: "Copy Image",
    });
  }
  if (mediaType === "video") {
    items.push({
      click: () => {
        guest.copyVideoFrameAt(x, y);
      },
      label: "Copy Video Frame",
    });
  }
  items.push(
    {
      click: () => {
        void clipboard.writeText(srcURL);
      },
      label: `Copy ${noun} Address`,
    },
    { type: "separator" },
  );
  return items;
}

// Save Image As… and Copy Image over a picture that has only its pixels.
// Chrome saves one with `SaveImageAt`, which Electron doesn't expose, so the
// page hands over the pixels as a `data:` address, which goes the way any
// Save Image As… does. Only in the page's top frame, where the menu's point
// is the document's; a canvas whose pixels came from another site refuses
// to hand them over, and the save does nothing.
function drawnImageItems(
  guest: WebContents,
  { frame, x, y }: ContextMenuParams,
): MenuItemConstructorOptions[] {
  return [
    ...(frame !== null && frame.parent === null
      ? [
          {
            click: () => {
              const zoom = guest.getZoomFactor();
              void frame
                .executeJavaScript(
                  pixelsAtScript(Math.round(x / zoom), Math.round(y / zoom)),
                )
                .then((dataURL: unknown) => {
                  if (typeof dataURL === "string") {
                    saveAsFromPage(guest, dataURL);
                  }
                })
                .catch((error: unknown) => {
                  log.warn("Couldn't read the picture to save", error);
                });
            },
            label: "Save Image As…",
          },
        ]
      : []),
    {
      click: () => {
        guest.copyImageAt(x, y);
      },
      label: "Copy Image",
    },
    { type: "separator" },
  ];
}

// The picture at a point of the page as a PNG `data:` address: a canvas's
// pixels, or a picture's own `data:` address; null for anything else or a
// canvas another site's pixels taint.
function pixelsAtScript(x: number, y: number) {
  return `(() => {
    const element = document.elementFromPoint(${x}, ${y});
    if (element instanceof HTMLCanvasElement) {
      try {
        return element.toDataURL("image/png");
      } catch {
        return null;
      }
    }
    if (element instanceof HTMLImageElement && element.src.startsWith("data:")) {
      return element.src;
    }
    return null;
  })()`;
}
