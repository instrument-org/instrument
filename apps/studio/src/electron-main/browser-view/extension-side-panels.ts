import { publisher } from "@/electron-main/rpc/publisher";
import {
  extensionRecord,
  updateExtensionRecord,
} from "@/electron-main/stores/workspace/browser-extensions";
import { type ExtensionSidePanel } from "@/shared/browser-extensions";
import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import {
  BrowserWindow,
  type Extension,
  type Session,
  type WebContents,
  webContents,
} from "electron";
import { type ElectronChromeExtensions } from "electron-chrome-extensions";
import { z } from "zod";

import { guests } from "./guest-registry";
import { log } from "./log";

const OptionsSchema = z.object({
  enabled: z.boolean().optional(),
  path: z.string().optional(),
  tabId: z.number().int().optional(),
});

const PlaceSchema = z
  .object({
    tabId: z.number().int().optional(),
    windowId: z.number().int().optional(),
  })
  .optional();

const BehaviorSchema = z.object({
  openPanelOnActionClick: z.boolean().optional(),
});

const ManifestSchema = z
  .object({
    side_panel: z.object({ default_path: z.string().optional() }).optional(),
  })
  .catch({});

interface Options {
  enabled?: boolean;
  path?: string;
}

/** An extension's panel open at a path of the extension's own. */
interface OpenPanel {
  extensionId: string;
  path: string;
}

/**
 * The panels open for one tab, one per tab by the tab's target: an
 * extension's panel opened in a tab it set its own options for, as Chrome
 * keeps a contextual entry with its tab.
 */
const tabPanels = new Map<BrowserTargetId, OpenPanel & { tab: WebContents }>();

/**
 * The panels open for a whole window, one per window by its id: shown
 * beside every tab there that has no panel of its own, and kept across
 * tab switches, as Chrome keeps a global entry with its window.
 */
const windowPanels = new Map<number, OpenPanel>();

/** What each extension set of its panel for one tab, by the tab's guest. */
const tabOptions = new WeakMap<WebContents, Map<string, Options>>();

/** What each running extension set of its panel for every tab, kept until it unloads, as Chrome keeps it (`SidePanelService`). */
const globalOptions = new Map<string, Options>();

/** The tabs whose going closes their panel. */
const watchedTabs = new WeakSet<WebContents>();

/** The windows whose closing closes their panel. */
const watchedWindows = new Set<number>();

/** The extensions and their session, once the calls are answered. */
let running: null | {
  extensions: ElectronChromeExtensions;
  session: Session;
} = null;

/** Where an extension's panel path points, or undefined for one outside the extension. */
function urlOf(extensionId: string, path: string): string | undefined {
  const base = `chrome-extension://${extensionId}/`;
  const url = URL.parse(path, base);
  return url?.href.startsWith(base) ? url.href : undefined;
}

/** The extension's panel for every tab: what it set, over its manifest's `side_panel`. */
function defaultOptionsOf(extension: Extension): Options {
  const set = globalOptions.get(extension.id);
  const path =
    set?.path ??
    ManifestSchema.parse(extension.manifest).side_panel?.default_path;
  return {
    enabled: set?.enabled ?? true,
    ...(path === undefined ? {} : { path }),
  };
}

/**
 * The extension's panel in `tab`: what it set for the tab in place of what
 * it set for every tab, as Chrome's are (`SidePanelService::GetOptions`),
 * so a panel turned off for every tab and on for one opens in that one. A
 * tab's own options with no path take the one for every tab.
 */
function optionsIn(
  extension: Extension,
  tab: WebContents | undefined,
): Options {
  const own = tab ? tabOptions.get(tab)?.get(extension.id) : undefined;
  const all = defaultOptionsOf(extension);
  if (!own) {
    return all;
  }
  const path = own.path ?? all.path;
  return {
    enabled: own.enabled ?? true,
    ...(path === undefined ? {} : { path }),
  };
}

function publishChange() {
  publisher.publish("browser.extension-side-panels-changed", null);
}

/** The window a tab is in, as the extensions see it. */
function windowIdOf(tab: WebContents): number | undefined {
  return running?.extensions.getTabDetails(tab)?.windowId;
}

/** The guest of a tab's target, while it has one. */
function guestOf(targetId: BrowserTargetId): WebContents | undefined {
  for (const record of guests.records()) {
    if (record.entry?.targetId === targetId && !record.contents.isDestroyed()) {
      return record.contents;
    }
  }
  return undefined;
}

/**
 * Whether a window's panel shows beside `tab`: not where the extension
 * turned its panel off for the tab, or gave the tab a page of its own.
 */
function showsBeside(panel: OpenPanel, tab: WebContents): boolean {
  const extension = running?.session.extensions.getExtension(panel.extensionId);
  if (!extension) {
    return false;
  }
  const { enabled, path } = optionsIn(extension, tab);
  return enabled === true && path === panel.path;
}

type PanelPlace = { targetId: BrowserTargetId } | { windowId: number };

/**
 * The panel shown beside a tab: its own, else its window's where that
 * shows beside it, with where it is open.
 */
function shownAt(
  targetId: BrowserTargetId,
): { panel: OpenPanel; place: PanelPlace } | undefined {
  const own = tabPanels.get(targetId);
  if (own) {
    return { panel: own, place: { targetId } };
  }
  const tab = guestOf(targetId);
  const windowId = tab === undefined ? undefined : windowIdOf(tab);
  const panel = windowId === undefined ? undefined : windowPanels.get(windowId);
  return tab && windowId !== undefined && panel && showsBeside(panel, tab)
    ? { panel, place: { windowId } }
    : undefined;
}

/**
 * The extension side panels for the window with id `windowId`: every
 * tab's own (each window shows those of its tabs), and the window's, with
 * the tabs it does not show beside. Each window keeps a page for each one
 * and shows, in its group's side panel, the one beside the tab with the
 * keyboard.
 */
export function listExtensionSidePanels(
  windowId: number | undefined,
): ExtensionSidePanel[] {
  const listed: ExtensionSidePanel[] = [];
  const add = (
    panel: OpenPanel,
    place: Pick<ExtensionSidePanel, "hiddenIn" | "key" | "targetId">,
  ) => {
    const extension = running?.session.extensions.getExtension(
      panel.extensionId,
    );
    const url = urlOf(panel.extensionId, panel.path);
    if (extension && url) {
      listed.push({
        extensionId: extension.id,
        name: extension.name,
        url,
        ...place,
      });
    }
  };
  for (const [targetId, panel] of tabPanels) {
    add(panel, { hiddenIn: [], key: targetId, targetId });
  }
  const panel = windowId === undefined ? undefined : windowPanels.get(windowId);
  if (panel) {
    const hiddenIn: BrowserTargetId[] = [];
    for (const record of guests.records()) {
      const targetId = record.entry?.targetId;
      if (
        targetId !== undefined &&
        !record.contents.isDestroyed() &&
        windowIdOf(record.contents) === windowId &&
        !showsBeside(panel, record.contents)
      ) {
        hiddenIn.push(targetId);
      }
    }
    add(panel, { hiddenIn, key: `window:${String(windowId)}`, targetId: null });
  }
  return listed;
}

/** Whether a `<webview>` mounting beside `targetId`'s tab asks for the panel page shown there. */
export function isExtensionSidePanelAt(
  targetId: BrowserTargetId,
  src: string | undefined,
): boolean {
  const shown = shownAt(targetId);
  return (
    shown !== undefined &&
    src !== undefined &&
    src === urlOf(shown.panel.extensionId, shown.panel.path)
  );
}

/** Where an extension's panel event says it was, as `sidePanel.onOpened` and `onClosed` carry it. */
function eventInfo(
  panel: OpenPanel,
  place: { tab: WebContents } | { windowId: number },
): { path: string; tabId?: number; windowId: number } {
  return "tab" in place
    ? {
        path: panel.path,
        tabId: place.tab.id,
        windowId: windowIdOf(place.tab) ?? -1,
      }
    : { path: panel.path, windowId: place.windowId };
}

/** Tells an extension its panel closed. */
function tellClosed(
  extensions: ElectronChromeExtensions,
  panel: OpenPanel,
  place: { tab: WebContents } | { windowId: number },
) {
  if ("tab" in place && place.tab.isDestroyed()) {
    return;
  }
  extensions.sendExtensionEvent(
    panel.extensionId,
    "sidePanel.onClosed",
    eventInfo(panel, place),
  );
}

/** Closes the panel open for a tab alone, telling its extension. */
function closeInTab(
  extensions: ElectronChromeExtensions,
  targetId: BrowserTargetId,
) {
  const panel = tabPanels.get(targetId);
  if (!panel) {
    return;
  }
  tabPanels.delete(targetId);
  log.info(
    `extension ${panel.extensionId} side panel closed target=${targetId}`,
  );
  publishChange();
  tellClosed(extensions, panel, { tab: panel.tab });
}

/** Closes the panel open for a window, telling its extension. */
function closeInWindow(extensions: ElectronChromeExtensions, windowId: number) {
  const panel = windowPanels.get(windowId);
  if (!panel) {
    return;
  }
  windowPanels.delete(windowId);
  log.info(
    `extension ${panel.extensionId} side panel closed window=${windowId}`,
  );
  publishChange();
  tellClosed(extensions, panel, { windowId });
}

function watchTab(tab: WebContents) {
  if (watchedTabs.has(tab)) {
    return;
  }
  watchedTabs.add(tab);
  tab.once("destroyed", () => {
    for (const [id, each] of tabPanels) {
      if (each.tab === tab) {
        tabPanels.delete(id);
        publishChange();
      }
    }
  });
}

function watchWindow(windowId: number) {
  const window = BrowserWindow.fromId(windowId);
  if (!window || watchedWindows.has(windowId)) {
    return;
  }
  watchedWindows.add(windowId);
  window.once("closed", () => {
    watchedWindows.delete(windowId);
    if (windowPanels.delete(windowId)) {
      publishChange();
    }
  });
}

/**
 * Opens an extension's panel for a window, in place of another
 * extension's there. Throws, as Chrome does, when the extension has no
 * panel for every tab.
 */
function openInWindow(
  extensions: ElectronChromeExtensions,
  extension: Extension,
  windowId: number,
): void {
  const { enabled, path } = defaultOptionsOf(extension);
  if (!enabled || path === undefined) {
    throw new Error(`No active side panel for windowId: ${windowId}`);
  }
  const was = windowPanels.get(windowId);
  if (was?.extensionId === extension.id) {
    return;
  }
  if (was) {
    closeInWindow(extensions, windowId);
  }
  const panel = { extensionId: extension.id, path };
  windowPanels.set(windowId, panel);
  watchWindow(windowId);
  log.info(`extension ${extension.id} side panel opened window=${windowId}`);
  publishChange();
  extensions.sendExtensionEvent(
    extension.id,
    "sidePanel.onOpened",
    eventInfo(panel, { windowId }),
  );
}

/**
 * Opens an extension's panel beside a tab: for the tab alone when the
 * extension set the tab options of its own, else for the tab's window, as
 * Chrome picks between a contextual and a global entry. A panel of another
 * extension open for the tab alone closes so this one shows. Throws, as
 * Chrome does, for a tab the extension has no panel in.
 */
function openIn(
  extensions: ElectronChromeExtensions,
  extension: Extension,
  tab: WebContents,
): void {
  const targetId = guests.entryOf(tab.id)?.targetId;
  const { enabled, path } = optionsIn(extension, tab);
  if (!targetId || !enabled || path === undefined) {
    throw new Error(`No active side panel for tabId: ${tab.id}`);
  }
  const was = tabPanels.get(targetId);
  if (!tabOptions.get(tab)?.has(extension.id)) {
    const windowId = windowIdOf(tab);
    if (windowId === undefined) {
      throw new Error(`No active side panel for tabId: ${tab.id}`);
    }
    if (was) {
      closeInTab(extensions, targetId);
    }
    openInWindow(extensions, extension, windowId);
    return;
  }
  if (was?.extensionId === extension.id) {
    return;
  }
  if (was) {
    closeInTab(extensions, targetId);
  }
  const panel = { extensionId: extension.id, path, tab };
  tabPanels.set(targetId, panel);
  watchTab(tab);
  log.info(`extension ${extension.id} side panel opened target=${targetId}`);
  publishChange();
  extensions.sendExtensionEvent(
    extension.id,
    "sidePanel.onOpened",
    eventInfo(panel, { tab }),
  );
}

/**
 * Brings each open panel of an extension in line with what it set: one
 * turned off, or left with no page, closes; one given another page goes
 * there. The windows hear of it either way, since which tabs a window's
 * panel shows beside may have changed.
 */
function followOptions(
  extensions: ElectronChromeExtensions,
  extension: Extension,
) {
  for (const [targetId, panel] of tabPanels) {
    if (panel.extensionId !== extension.id) {
      continue;
    }
    const { enabled, path } = optionsIn(extension, panel.tab);
    if (!enabled || path === undefined) {
      closeInTab(extensions, targetId);
    } else if (path !== panel.path) {
      panel.path = path;
    }
  }
  const { enabled, path } = defaultOptionsOf(extension);
  for (const [windowId, panel] of windowPanels) {
    if (panel.extensionId !== extension.id) {
      continue;
    }
    if (!enabled || path === undefined) {
      closeInWindow(extensions, windowId);
    } else if (path !== panel.path) {
      panel.path = path;
    }
  }
  publishChange();
}

/** Closes the panel shown beside a tab, its own or its window's, for the button beside the extensions in its row. */
export function closeExtensionSidePanel(targetId: BrowserTargetId): void {
  const shown = shownAt(targetId);
  if (!running || !shown) {
    return;
  }
  if ("targetId" in shown.place) {
    closeInTab(running.extensions, shown.place.targetId);
  } else {
    closeInWindow(running.extensions, shown.place.windowId);
  }
}

/**
 * `chrome.sidePanel`, as Chrome draws it: an extension's panel opens for
 * the window and stays beside each of its tabs as the person switches
 * between them, unless the extension gave a tab options of its own, where
 * the panel opens for that tab alone; the one beside the tab with the
 * keyboard shows in its group's side panel. What an extension sets for one
 * tab stays with that tab's guest, and what it sets for every tab lasts
 * while it runs; whether its button opens its panel is kept with its record
 * across launches, as Chrome keeps both. `open` asks for no click from the
 * person, which Chrome does.
 */
export function answerSidePanelCalls(
  extensions: ElectronChromeExtensions,
  session: Session,
): void {
  running = { extensions, session };
  const tabOf = (tabId: number): WebContents => {
    const tab = webContents.fromId(tabId);
    if (!tab || extensions.getTabDetails(tab) === undefined) {
      throw new Error(`No tab with id: ${tabId}.`);
    }
    return tab;
  };
  const placeOf = (
    place: z.output<typeof PlaceSchema>,
  ): { tab: WebContents } | { windowId: number } => {
    if (place?.tabId !== undefined) {
      return { tab: tabOf(place.tabId) };
    }
    if (place?.windowId === undefined) {
      throw new Error(
        "At least one of `tabId` and `windowId` must be provided",
      );
    }
    return { windowId: place.windowId };
  };
  const options = { permission: "sidePanel" } as const;

  extensions.handleApiCall(
    "sidePanel.setOptions",
    ({ extension }, asked) => {
      const { tabId, ...set } = OptionsSchema.parse(asked);
      if (set.path !== undefined && !urlOf(extension.id, set.path)) {
        throw new Error(`Invalid path: ${set.path}`);
      }
      if (tabId === undefined) {
        globalOptions.set(extension.id, {
          ...globalOptions.get(extension.id),
          ...set,
        });
      } else {
        const tab = tabOf(tabId);
        const own = tabOptions.get(tab) ?? new Map<string, Options>();
        own.set(extension.id, { ...own.get(extension.id), ...set });
        tabOptions.set(tab, own);
      }
      followOptions(extensions, extension);
    },
    options,
  );
  extensions.handleApiCall(
    "sidePanel.getOptions",
    ({ extension }, asked) => {
      const { tabId } = OptionsSchema.parse(asked ?? {});
      const tab = tabId === undefined ? undefined : tabOf(tabId);
      return {
        ...optionsIn(extension, tab),
        ...(tabId === undefined ? {} : { tabId }),
      };
    },
    options,
  );
  extensions.handleApiCall(
    "sidePanel.setPanelBehavior",
    ({ extension }, asked) => {
      const { openPanelOnActionClick } = BehaviorSchema.parse(asked);
      if (openPanelOnActionClick === undefined) {
        return;
      }
      const kept = extensionRecord(extension.id)?.sidePanel ?? {};
      updateExtensionRecord(extension.id, {
        sidePanel: { ...kept, openOnActionClick: openPanelOnActionClick },
      });
    },
    options,
  );
  extensions.handleApiCall(
    "sidePanel.getPanelBehavior",
    ({ extension }) => ({
      openPanelOnActionClick:
        extensionRecord(extension.id)?.sidePanel.openOnActionClick ?? false,
    }),
    options,
  );
  extensions.handleApiCall(
    "sidePanel.getLayout",
    () => ({ side: "right" }),
    options,
  );
  extensions.handleApiCall(
    "sidePanel.open",
    ({ extension }, place) => {
      const at = placeOf(PlaceSchema.parse(place));
      if ("tab" in at) {
        openIn(extensions, extension, at.tab);
      } else {
        openInWindow(extensions, extension, at.windowId);
      }
    },
    options,
  );
  extensions.handleApiCall(
    "sidePanel.close",
    ({ extension }, place) => {
      const at = placeOf(PlaceSchema.parse(place));
      if ("windowId" in at) {
        if (windowPanels.get(at.windowId)?.extensionId !== extension.id) {
          throw new Error(`No active side panel for windowId: ${at.windowId}`);
        }
        closeInWindow(extensions, at.windowId);
        return;
      }
      const targetId = guests.entryOf(at.tab.id)?.targetId;
      const shown = targetId === undefined ? undefined : shownAt(targetId);
      if (!targetId || shown?.panel.extensionId !== extension.id) {
        throw new Error(`No active side panel for tabId: ${at.tab.id}`);
      }
      closeExtensionSidePanel(targetId);
    },
    options,
  );

  // With `openPanelOnActionClick`, the extension's button opens its panel
  // beside the tab, or closes it there, ahead of its popup and `onClicked`.
  extensions.setActionClickHandler((extensionId, tab) => {
    const extension = session.extensions.getExtension(extensionId);
    if (
      !extension ||
      !extensionRecord(extensionId)?.sidePanel.openOnActionClick
    ) {
      return false;
    }
    const targetId = guests.entryOf(tab.id)?.targetId;
    if (targetId && shownAt(targetId)?.panel.extensionId === extensionId) {
      closeExtensionSidePanel(targetId);
      return true;
    }
    try {
      openIn(extensions, extension, tab);
      return true;
    } catch {
      return false;
    }
  });

  session.extensions.on("extension-unloaded", (_event, extension) => {
    globalOptions.delete(extension.id);
    for (const [targetId, panel] of tabPanels) {
      if (panel.extensionId === extension.id) {
        tabPanels.delete(targetId);
        publishChange();
      }
    }
    for (const [windowId, panel] of windowPanels) {
      if (panel.extensionId === extension.id) {
        windowPanels.delete(windowId);
        publishChange();
      }
    }
  });
}
