import { isDeveloperMode } from "@/electron-main/stores/workspace/preferences";
import {
  copiedLinkOf,
  type LinkMenuRowId,
  linkKindOf,
  linkMenuRows,
} from "@/shared/link-menu";
import { linkToHighlight } from "@/shared/text-fragment";
import {
  clipboard,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { noop } from "radashi";

import { downloadFromPage, saveAsFromPage } from "./downloads";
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
  /** Whether this page may send a tab to the address: see `mayPageNavigateTo`. */
  mayOpen: (url: string) => boolean;
  /** Opens a link into the app (`instrument://`) in the page's own tab (`here`) or a place of the window's own; absent where the window has none. */
  openApp?: (url: string, place: GuestLinkPlace | "here") => void;
  /** Opens the address in a place of the window's own; absent where the window has none. */
  openIn?: (url: string, place: GuestLinkPlace) => void;
  /** Asks the window to step the tab the page is in, which runs into the page's own history first. */
  step: (direction: "back" | "forward") => void;
}

/** Wire user input the agent-browser guest needs to be usable directly: a
 * right-click context menu. Thumb buttons over the page are the window's: see
 * `handThumbsToWindow` in the page's preload. */
export function attachGuestInteractions(
  guest: WebContents,
  places: GuestLinkPlaces,
) {
  guest.on("context-menu", (_event, params) => {
    Menu.buildFromTemplate(contextMenuTemplate(guest, params, places)).popup();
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
  const items: MenuItemConstructorOptions[] = [...spellingItems(guest, params)];

  // Back, Forward and Reload are about the page, so they are offered over
  // the page itself and not over a link, a picture or text, as a browser
  // offers them.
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
    );
  }

  if (params.linkURL) {
    items.push(...linkItems(guest, params, places), { type: "separator" });
  }

  items.push(...media);

  if (hasText) {
    items.push(
      { enabled: editFlags.canCut, label: "Cut", role: "cut" },
      { enabled: editFlags.canCopy, label: "Copy", role: "copy" },
      ...highlightLinkItems(params),
      { enabled: editFlags.canPaste, label: "Paste", role: "paste" },
      { type: "separator" },
      { label: "Select All", role: "selectAll" },
    );
  }

  if (isDeveloperMode()) {
    items.push(
      { type: "separator" },
      {
        click: () => {
          guest.inspectElement(params.x, params.y);
        },
        label: "Inspect Element",
      },
    );
  }

  return items;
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
        downloadFromPage(guest, url);
        return;
      }
      case "downloadAs": {
        saveAsFromPage(guest, url);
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
      default: {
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

const MEDIA_NOUNS = { audio: "Audio", image: "Image", video: "Video" };

// What a browser offers over an image, a video or an audio player, in its
// order, below the items for a link the media sits in.
function mediaItems(
  guest: WebContents,
  { hasImageContents, mediaType, srcURL, x, y }: ContextMenuParams,
  places: GuestLinkPlaces,
): MenuItemConstructorOptions[] {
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
  items.push({
    click: () => {
      saveAsFromPage(guest, srcURL);
    },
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
