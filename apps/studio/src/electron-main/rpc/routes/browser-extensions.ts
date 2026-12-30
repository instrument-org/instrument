import {
  acceptExtensionUpdate,
  addBrowserExtension,
  answerExtensionInstall,
  chooseExtensionActionMenuItem,
  closeExtensionDesktopAppSteps,
  listBrowserExtensions,
  listExtensionActionMenu,
  listExtensionsElsewhere,
  openExtensionDesktopApp,
  recheckExtensionConnections,
  removeBrowserExtension,
  runExtensionKeyFromWindow,
  setBrowserExtensionEnabled,
  setBrowserExtensionPinned,
  setBrowserExtensionWithoutDesktopApp,
} from "@/electron-main/browser-view/extensions";
import {
  closeExtensionSidePanel,
  listExtensionSidePanels,
} from "@/electron-main/browser-view/extension-side-panels";
import { recordPersonAction } from "@/electron-main/lib/actions";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import {
  BrowserExtensionSchema,
  ExtensionElsewhereSchema,
  ExtensionMenuItemSchema,
  ExtensionSidePanelSchema,
} from "@/shared/browser-extensions";
import { liveRead } from "@instrument-org/workspace/rpc";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/schemas";
import { eventIterator } from "@orpc/server";
import { webContents } from "electron";
import { z } from "zod";

import { base } from "../base";
import { publisher } from "../publisher";

/**
 * The extensions the in-app browser runs, for the window's row, its puzzle
 * menu and the Extensions page: what is installed, kept current as one is
 * added, removed, turned on or off, updated, pinned or heard from its desktop
 * app, and taking one out.
 * Adding one goes through the Chrome Web Store's own button in a tab, or
 * `add` for one on another of the person's computers, and either asks a
 * question the window answers here.
 */
const live = {
  /** The extensions on the person's other computers that are not on this one. */
  elsewhere: base
    .output(eventIterator(z.array(ExtensionElsewhereSchema)))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [
          publisher.subscribe("browser.extensions-changed", { signal }),
        ],
        read: listExtensionsElsewhere,
      });
    }),
  list: base
    .output(eventIterator(z.array(BrowserExtensionSchema)))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [
          publisher.subscribe("browser.extensions-changed", { signal }),
        ],
        read: listBrowserExtensions,
      });
    }),
  /** The extension side panels for the calling window, each with the page it shows. */
  sidePanels: base
    .output(eventIterator(z.array(ExtensionSidePanelSchema)))
    .handler(async function* ({ context, signal }) {
      const windowId = webContents.fromId(context.webContentsId)
        ? getCallingWindow(context.webContentsId)?.id
        : undefined;
      yield* liveRead({
        changes: [
          publisher.subscribe("browser.extension-side-panels-changed", {
            signal,
          }),
        ],
        read: () => listExtensionSidePanels(windowId),
      });
    }),
};

const events = {
  installAnswered: base.handler(async function* ({ signal }) {
    for await (const event of publisher.subscribe(
      "browser.extension-install-answered",
      { signal },
    )) {
      yield event;
    }
  }),
  installAsked: base.handler(async function* ({ signal }) {
    for await (const event of publisher.subscribe(
      "browser.extension-install-asked",
      { signal },
    )) {
      yield event;
    }
  }),
};

const answerInstall = base
  .input(z.object({ allow: z.boolean(), askId: z.string() }))
  .handler(({ input }) => {
    answerExtensionInstall(input.askId, input.allow);
  });

/** Closes the extension side panel shown beside a tab, for its Close Side Panel button. */
const closeSidePanel = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    closeExtensionSidePanel(input.targetId);
  });

/** Closes the card of steps beside an extension's desktop app, for Cancel while the window waits on it. */
const closeDesktopAppSteps = base
  .input(z.object({ id: z.string() }))
  .handler(({ input }) => {
    closeExtensionDesktopAppSteps(input.id);
  });

const openDesktopApp = base
  .input(z.object({ id: z.string() }))
  .handler(async ({ context, input }) => {
    await openExtensionDesktopApp(input.id, {
      comeBack: focusAppWindow,
      opener: getCallingWindow(context.webContentsId),
    });
  });

/** Asks each extension's desktop app again, for a window coming back to the front. */
const recheck = base.handler(async () => {
  await recheckExtensionConnections();
});

/** The items an extension put in its button's right-click menu. */
const actionMenu = base
  .input(z.object({ id: z.string() }))
  .output(z.array(ExtensionMenuItemSchema))
  .handler(({ input }) => listExtensionActionMenu(input.id));

/** Chooses an item of an extension's button menu, by its place in the menu and its submenus. */
const chooseActionMenuItem = base
  .input(z.object({ id: z.string(), path: z.array(z.number().int()) }))
  .handler(({ input }) => {
    chooseExtensionActionMenuItem(input.id, input.path);
  });

/** A chord pressed in the window's own controls that they left alone, for the extensions' shortcuts. */
const pressKey = base
  .input(
    z.object({
      alt: z.boolean(),
      code: z.string(),
      control: z.boolean(),
      key: z.string(),
      meta: z.boolean(),
      shift: z.boolean(),
    }),
  )
  .handler(({ context, input }) => {
    const from = webContents.fromId(context.webContentsId);
    if (from) {
      runExtensionKeyFromWindow(input, from);
    }
  });

/** An installed extension's name, for the action log. */
async function extensionName(id: string): Promise<string | undefined> {
  return (await listBrowserExtensions()).find(
    (extension) => extension.id === id,
  )?.name;
}

const remove = base
  .input(z.object({ id: z.string() }))
  .handler(async ({ input }) => {
    const name = await extensionName(input.id);
    if ((await removeBrowserExtension(input.id)) && name !== undefined) {
      recordPersonAction({
        did: "removed",
        kind: "change",
        name,
        thing: "extension",
      });
    }
  });

/** Adds an extension from the store, answering once it is added or the person said no. */
const add = base
  .input(z.object({ id: z.string() }))
  .handler(async ({ input }) => {
    await addBrowserExtension(input.id);
  });

/** Takes an update that asks for more than the version that runs. */
const acceptUpdate = base
  .input(z.object({ id: z.string(), version: z.string() }))
  .handler(async ({ input }) => {
    await acceptExtensionUpdate(input.id, input.version);
  });

const setEnabled = base
  .input(z.object({ enabled: z.boolean(), id: z.string() }))
  .handler(async ({ input }) => {
    await setBrowserExtensionEnabled(input.id, input.enabled);
    const name = await extensionName(input.id);
    if (name !== undefined) {
      recordPersonAction({
        did: input.enabled ? "turned on" : "turned off",
        kind: "change",
        name,
        thing: "extension",
      });
    }
  });

const setPinned = base
  .input(z.object({ id: z.string(), pinned: z.boolean() }))
  .handler(({ input }) => {
    setBrowserExtensionPinned(input.id, input.pinned);
  });

const setWithoutDesktopApp = base
  .input(z.object({ id: z.string(), without: z.boolean() }))
  .handler(({ input }) => {
    setBrowserExtensionWithoutDesktopApp(input.id, input.without);
  });

export const browserExtensions = {
  acceptUpdate,
  actionMenu,
  add,
  answerInstall,
  chooseActionMenuItem,
  closeDesktopAppSteps,
  closeSidePanel,
  events,
  live,
  openDesktopApp,
  pressKey,
  recheck,
  remove,
  setEnabled,
  setPinned,
  setWithoutDesktopApp,
};
