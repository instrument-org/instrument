import { APP_NAME } from "@instrument-org/shared";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "@instrument-org/workspace/client";
import { z } from "zod";

/** An extension the in-app browser runs, as main lists it and the window draws it. */
export const BrowserExtensionSchema = z.object({
  /** What its desktop app says of this browser; null for one with no app, or one not heard from yet. */
  connection: z.enum(["connected", "no-app", "refused"]).nullable(),
  description: z.string(),
  /** The app on this computer it talks to, when it has one, with that app's page on adding a browser. */
  desktopApp: z.object({ help: z.string(), name: z.string() }).nullable(),
  /** Whether it runs; one a person turned off stays installed. */
  enabled: z.boolean(),
  /** Its own icon as a data URL, the one its manifest names; null for a manifest that names none. */
  icon: z.string().nullable(),
  id: z.string(),
  name: z.string(),
  /** The line saying its main job does not work in the in-app browser, for one known not to. */
  notWorking: z.string().nullable(),
  /** Its options page's address, for the Options item; null for one with none, or one turned off. */
  optionsPage: z.string().nullable(),
  /** Whether the person chose to use it without the desktop app that refuses this browser, so its button opens it as it is. */
  withoutDesktopApp: z.boolean(),
  /** Whether its button is in the browser's row. */
  pinned: z.boolean(),
  /** Whether the card of steps for connecting its desktop app is up. */
  stepsCardUp: z.boolean(),
  /** Its features that will not work in the in-app browser, in a person's words. */
  unsupported: z.array(z.string()),
  /** A newer version that asks for more than the person agreed to, in lines of what is new. */
  update: z
    .object({ lines: z.array(z.string()), version: z.string() })
    .nullable(),
  version: z.string(),
});
export type BrowserExtension = z.output<typeof BrowserExtensionSchema>;

/** An extension on another of the person's computers and not on this one, which the Extensions page offers to add here. */
export const ExtensionElsewhereSchema = BrowserExtensionSchema.pick({
  icon: true,
  id: true,
  name: true,
});
export type ExtensionElsewhere = z.output<typeof ExtensionElsewhereSchema>;

/** An item an extension put in its button's right-click menu (`chrome.contextMenus` for `action`), by its place among its siblings. */
export const ExtensionMenuItemSchema = z.object({
  checked: z.boolean(),
  get children(): z.ZodArray<typeof ExtensionMenuItemSchema> {
    return z.array(ExtensionMenuItemSchema);
  },
  enabled: z.boolean(),
  kind: z.enum(["checkbox", "item", "separator", "submenu"]),
  label: z.string(),
});
export type ExtensionMenuItem = z.output<typeof ExtensionMenuItemSchema>;

/** An extension's page open in a tab's side panel (`chrome.sidePanel`), as main lists them for the windows. */
export const ExtensionSidePanelSchema = z.object({
  extensionId: z.string(),
  /** The tabs a window's panel does not show beside, where the extension turned it off or gave the tab a page of its own. */
  hiddenIn: z.array(BrowserTargetIdSchema),
  /** The panel's own name, which its page is kept by: its tab's target for a tab's panel, its window for a window's. */
  key: z.string(),
  name: z.string(),
  /** The tab a tab's panel is open for, or null for a window's panel, shown beside every tab of the window but those in `hiddenIn`. */
  targetId: BrowserTargetIdSchema.nullable(),
  url: z.string(),
});
export type ExtensionSidePanel = z.output<typeof ExtensionSidePanelSchema>;

/**
 * The `<webview>` partition an extension side panel mounts with, naming
 * the tab it first shows beside: `will-attach-webview` reads it to give the
 * panel the browser's session, as `browserPartition` does for a tab.
 */
const SIDE_PANEL_PARTITION_PREFIX = "persist:extension-side-panel:";

export function sidePanelPartition(targetId: BrowserTargetId): string {
  return `${SIDE_PANEL_PARTITION_PREFIX}${encodeURIComponent(targetId)}`;
}

export function targetIdFromSidePanelPartition(
  partition: string | undefined,
): BrowserTargetId | null {
  if (!partition?.startsWith(SIDE_PANEL_PARTITION_PREFIX)) {
    return null;
  }
  try {
    const result = BrowserTargetIdSchema.safeParse(
      decodeURIComponent(partition.slice(SIDE_PANEL_PARTITION_PREFIX.length)),
    );
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * What the window's extension buttons name the in-app browser's session by;
 * the main process maps the name to the session (`browser-view/extensions.ts`).
 */
export const BROWSER_EXTENSIONS_SESSION = "browser";

/** The Chrome Web Store, where an extension is added from, in a tab of the in-app browser. */
export const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/";

/** An extension's own page on the Chrome Web Store. */
export function chromeWebStorePageOf(extensionId: string): string {
  return `${CHROME_WEB_STORE_URL}detail/${extensionId}`;
}

/**
 * The steps that get an extension's desktop app to take this browser, in
 * that app's own words, for the systems where it has a screen for it. Null
 * where it has none (Linux, where 1Password reads a file only root writes),
 * and the extension is used on its own instead.
 */
export function desktopAppSteps(
  appName: string,
  platform: "linux" | "mac" | "windows",
): null | { after?: string; detail?: string; keys?: string[]; text: string }[] {
  if (platform === "linux") {
    return null;
  }
  return [
    { text: `Unlock ${appName}` },
    platform === "mac"
      ? {
          // oxlint-disable-next-line studio/no-os-words -- a Mac's steps only
          keys: ["⌘", ","],
          text: "Open Settings",
        }
      : {
          // No shortcut to show there, so the step says where Settings is.
          detail:
            "Click your account at the top of the sidebar, then Settings.",
          text: "Open Settings",
        },
    { after: "in the sidebar", text: "Choose Browser" },
    {
      after:
        platform === "mac"
          ? `, then choose ${APP_NAME} in Applications`
          : `, then choose ${APP_NAME} where it is installed`,
      text: "Click Add Browser",
    },
  ];
}
