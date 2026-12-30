import { APP_NAME } from "@instrument-org/shared";
import {
  appCatalogChanges,
  AppSlugSchema,
  catalogEntryIconApp,
  isDesktopAppOnly,
  isOfferedOn,
  catalogEntriesFromBrowser,
  catalogEntriesOnThisMac,
  catalogEntryForApp,
  catalogEntryOfferedAt,
  catalogMacBundleIds,
  getAppCatalog,
  catalogSignInKind,
  catalogWayIn,
  offersAnotherAccount,
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
  wayOfApp,
  isWebAppAddress,
} from "@instrument-org/workspace/apps";
import { cloudServiceFolders } from "@instrument-org/workspace/files";
import { liveRead } from "@instrument-org/workspace/rpc";
import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/schemas";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openExternal } from "@/electron-main/lib/open-external";
import {
  getInstalledMacApps,
  getMacAppIconUrl,
  macAppsOpenedSince,
} from "@/electron-main/lib/file-open-target";
import { directoryIconFor } from "@/electron-main/lib/directory-icons";
import { allIconLooks, measureIconLooks } from "@/electron-main/lib/icon-looks";
import { IconLooksSchema } from "@/shared/icon-look";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import {
  againOnNextRun,
  hostClient,
  isWorkspaceNotStarted,
} from "@/electron-main/lib/workspace-host-client";
import { base } from "@/electron-main/rpc/base";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import {
  forgetConnectBannerHosts,
  noteConnectBannerHost,
  noteReadyToSetUpClosed,
  readConnectBannerHosts,
  readReadyToSetUpClosed,
} from "@/electron-main/stores/workspace/state";
import {
  connectBannerEntry,
  connectBannerHostsOffering,
} from "@/electron-main/lib/connect-banner";
import { eventIterator } from "@orpc/server";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import {
  openStepsWindow,
  type StepsWindow,
} from "@/electron-main/windows/steps-window";
import { type BrowserWindow } from "electron";
import { z } from "zod";

import { publisher } from "../publisher";
import { usedInBrowser } from "@/electron-main/browser-view/browser-sites";
import { readSiteNames } from "@/electron-main/browser-view/site-names";
import { siteAppName } from "@/electron-main/lib/site-app-name";
import {
  dropSignInCookies,
  finishSignInCookies,
  startSignInCookies,
} from "@/electron-main/browser-view/sign-in-cookies";

/** The icon of the Mac app an entry is drawn as (`catalogEntryIconApp`), where it is installed. */
async function macAppIconFor(
  entry: ReturnType<typeof getAppCatalog>[number],
): Promise<string | undefined> {
  const bundleId = catalogEntryIconApp(entry);
  return bundleId
    ? ((await getMacAppIconUrl(bundleId).catch(() => null)) ?? undefined)
    : undefined;
}

/** Fires each time macOS restyles its apps' icons, until `signal` aborts. */
function macIconRestyles(signal: AbortSignal | undefined) {
  return publisher.subscribe("apps.mac-icons-restyled", { signal });
}

const live = {
  /**
   * The directory: what the product knows how to reach before anyone
   * connects it, each service with the icon the build ships for it, if any.
   * Read from main's own copy, which answers before the workspace starts,
   * again only when a served copy changes it or macOS restyles icons.
   */
  catalog: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [appCatalogChanges(signal), macIconRestyles(signal)],
      read: readCatalog,
    });
  }),
  /**
   * `catalog` with only what a screen draws a service by (its name, site,
   * home and icon) and what the address field finds it by (its other names,
   * how much it is used and whether it is hidden), for the window's shell,
   * which names apps everywhere and reads none of the rest. A tenth of the
   * whole directory's size. Built from the entries and their icons alone,
   * without the card details `catalog` works out.
   */
  catalogMarks: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [appCatalogChanges(signal), macIconRestyles(signal)],
      read: () =>
        Promise.all(
          getAppCatalog().map(async (entry) => {
            const { aliases, domain, home, name, rank, slug, tier } = entry;
            const icon = await catalogIconFor(entry);
            return {
              ...(aliases === undefined ? {} : { aliases }),
              domain,
              ...(home === undefined ? {} : { home }),
              ...(icon === undefined ? {} : { icon }),
              name,
              // Whether its menu offers to connect another account.
              offersAnotherAccount: offersAnotherAccount(entry),
              ...(rank === undefined ? {} : { rank }),
              slug,
              tier,
            };
          }),
        ),
    });
  }),
  /**
   * The app step whose card of steps is up beside the other app, for the
   * card in the window that waits on it; null when none is.
   */
  stepsCard: base
    .output(
      eventIterator(
        z.object({ index: z.number(), slug: z.string() }).nullable(),
      ),
    )
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("apps.steps-card-changed", { signal })],
        read: () =>
          stepsCard ? { index: stepsCard.index, slug: stepsCard.slug } : null,
      });
    }),
};

/** The directory, each entry with the icon it is drawn with. */
function readCatalog() {
  return withIcons(getAppCatalog());
}

/** The slugs of directory entries whose card details threw, reported once each. */
const reportedEntries = new Set<string>();

/**
 * Directory entries with the icons they are drawn with, leaving out one
 * whose card details throw, so one entry this build cannot read costs only
 * its own card.
 */
async function withIcons(entries: ReturnType<typeof getAppCatalog>) {
  const cards = await Promise.all(
    entries.map(async (entry) => {
      try {
        return await withIcon(entry);
      } catch (error) {
        if (!reportedEntries.has(entry.slug)) {
          reportedEntries.add(entry.slug);
          captureServerException(error, {
            area: "apps",
            data: { slug: entry.slug },
          });
        }
        return undefined;
      }
    }),
  );
  return cards.filter((card) => card !== undefined);
}

/**
 * The directory's services the person uses in the in-app browser, most
 * recently used first, each by its slug and the host it was used on: read
 * from the history when the Apps page asks, never as pages load. A service
 * counts once it was used on three days in the last thirty, so a site looked
 * at once is left to the banner over its page.
 */
const fromBrowser = base
  .output(z.array(z.object({ host: z.string(), slug: z.string() })))
  .handler(() =>
    catalogEntriesFromBrowser(
      usedInBrowser(Date.now() - 30 * 24 * 60 * 60 * 1000),
      {
        minDays: 3,
      },
    ),
  );

/** How each app icon known before any is drawn sits on its plate (`icon-looks.ts`). */
const iconLooks = base.output(IconLooksSchema).handler(() => allIconLooks());

/** How the icons at these addresses sit on their plates, measured where none is known (`icon-looks.ts`). */
const measureIcons = base
  .input(z.object({ keys: z.array(z.string()).max(500) }))
  .output(IconLooksSchema)
  .handler(({ input }) => measureIconLooks(input.keys));

/**
 * The directory's services found on this computer: those whose app for macOS
 * is installed, most used first, each by its slug and that app's icon, then
 * those that keep a folder in step here. Asked when the Apps page asks, once
 * per session, and never stored.
 */
const onThisMac = base
  .output(z.array(z.object({ icon: z.string().optional(), slug: z.string() })))
  .handler(async () => {
    const installed = await getInstalledMacApps(catalogMacBundleIds()).catch(
      () => new Set<string>(),
    );
    const [apps, folders] = await Promise.all([
      Promise.all(
        catalogEntriesOnThisMac(installed).map(async ({ bundleId, slug }) => {
          const icon = await getMacAppIconUrl(bundleId).catch(() => null);
          return icon === null ? { slug } : { icon, slug };
        }),
      ),
      cloudServiceFolders().catch(() => []),
    ]);
    const known = new Set(apps.map((app) => app.slug));
    const inFolders = new Set(
      folders
        // A Mac has iCloud's folders whether or not the person uses iCloud Drive.
        .filter(
          ({ service }) =>
            !(process.platform === "darwin" && service === "icloud"),
        )
        .map(({ service }) => service),
    );
    return [
      ...apps,
      ...[...inFolders]
        .filter((slug) => !known.has(slug))
        .map((slug) => ({ slug })),
    ];
  });

/**
 * The directory's services, by slug, whose app for macOS is installed here
 * and was opened in the last week. Empty off macOS.
 */
const openedOnThisMac = base.output(z.array(z.string())).handler(async () => {
  const opened = await macAppsOpenedSince(
    catalogMacBundleIds(),
    Date.now() - 7 * 24 * 60 * 60 * 1000,
  ).catch(() => new Set<string>());
  return catalogEntriesOnThisMac(opened).map(({ slug }) => slug);
});

/**
 * What the banner over a page offers to add, when it offers anything
 * (`connectBannerEntry`): the directory's service, by its slug, as it is
 * drawn, what connecting it gets the person (for an AI service's card),
 * how it signs in, and the host it is offered on.
 */
const connectBannerAt = base
  .input(z.object({ url: z.string() }))
  .output(
    z
      .object({
        benefit: z.string().optional(),
        host: z.string(),
        icon: z.string().optional(),
        name: z.string(),
        signInKind: z.enum(["sign-in", "web"]).optional(),
        site: z.string(),
        slug: z.string(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const entry = connectBannerEntry({
      address: input.url,
      hostsShownOn: readConnectBannerHosts(),
      isOn: getWorkspacePreferences().get("suggestApps"),
    });
    if (entry === undefined) {
      return null;
    }
    const icon = await catalogIconFor(entry);
    const signInKind = catalogSignInKind(catalogWayIn(entry));
    return {
      ...(entry.benefit === undefined ? {} : { benefit: entry.benefit }),
      host: new URL(input.url).hostname,
      ...(icon === undefined ? {} : { icon }),
      name: entry.name,
      ...(signInKind === undefined ? {} : { signInKind }),
      site: `https://${entry.domain}`,
      slug: entry.slug,
    };
  });

/**
 * The directory's service whose web app a page is in, for the site card,
 * whether or not the workspace has an app of it and whatever the banner did:
 * as it is drawn, what connecting it gets the person, and how it signs in.
 */
const serviceAt = base
  .input(z.object({ url: z.string() }))
  .output(
    z
      .object({
        benefit: z.string().optional(),
        icon: z.string().optional(),
        name: z.string(),
        signInKind: z.enum(["sign-in", "web"]).optional(),
        site: z.string(),
        slug: z.string(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const entry = catalogEntryOfferedAt(input.url);
    if (entry === undefined) {
      return null;
    }
    const icon = await catalogIconFor(entry);
    const signInKind = catalogSignInKind(catalogWayIn(entry));
    return {
      ...(entry.benefit === undefined ? {} : { benefit: entry.benefit }),
      ...(icon === undefined ? {} : { icon }),
      name: entry.name,
      ...(signInKind === undefined ? {} : { signInKind }),
      site: `https://${entry.domain}`,
      slug: entry.slug,
    };
  });

const WebAppAddressSchema = z.string().refine(isWebAppAddress);

/**
 * What Add on the card of a site the directory doesn't list names its app
 * (`siteAppName`): the site's own name, read from the page open at the
 * address, else its domain's.
 */
const siteNameAt = base
  .input(z.object({ url: WebAppAddressSchema }))
  .output(z.string())
  .handler(async ({ input }) =>
    siteAppName({
      host: new URL(input.url).hostname,
      ...(await readSiteNames(input.url)),
    }),
  );

/** The banner offering to add an app showed on a host, so it doesn't show there again unless the host is forgotten. */
const connectBannerShown = base
  .input(z.object({ host: z.string().min(1) }))
  .handler(({ input }) => {
    noteConnectBannerHost(input.host);
  });

/** The banner's Add didn't add its service, so the banner can show on the host again. */
const connectBannerFailed = base
  .input(z.object({ host: z.string().min(1) }))
  .handler(({ input }) => {
    forgetConnectBannerHosts([input.host]);
  });

/** A directory entry with the icon it is drawn with. */
async function withIcon(entry: ReturnType<typeof getAppCatalog>[number]) {
  const way = catalogWayIn(entry);
  const keyWay = directoryKeyWay(entry);
  const localServer = catalogEntryLocalServer(entry);
  return {
    ...entry,
    // The Chrome extension its page adds, for a service reached only
    // through one.
    ...(way.kind === "extension" && {
      extension: { desktopApp: way.desktopApp, storeId: way.storeId },
    }),
    // Reached only through an app on this computer, so its maker's site is
    // not its to open.
    ...(isDesktopAppOnly(entry) && { desktopAppOnly: true }),
    // Whether setup and the Apps page suggest it on this computer; the
    // entry stays for an app already set up from it.
    offeredHere: isOfferedOn(entry),
    icon: await catalogIconFor(entry),
    // How Connect on the service's page will sign in, so its card names
    // the step it starts before anything is set up.
    signInKind: catalogSignInKind(way),
    // The key its card offers instead of that sign-in, where it lists one.
    ...(keyWay && { keyWay }),
    // What its page lists under that sign-in before anything is set up.
    otherWays: catalogOtherWays(entry),
    // Whether its page and the Apps search offer to connect another account.
    offersAnotherAccount: offersAnotherAccount(entry),
    // The server on this computer its Connect would run, which its card
    // says before anything is set up.
    ...(localServer && { localServer }),
  };
}

/**
 * The icon a directory entry is drawn with: the one the build ships for it, or
 * its Mac app's. An app connected from the entry falls back to the same one,
 * so the service looks the same before and after it is connected.
 */
async function catalogIconFor(
  entry: ReturnType<typeof getAppCatalog>[number],
): Promise<string | undefined> {
  return (await directoryIconFor(entry.slug)) ?? (await macAppIconFor(entry));
}

/**
 * A web app's site opened in a tab of the window's browser for its sign-in,
 * or that tab shown again: the browser's cookies are read now, unless the
 * sign-in in that tab already read them, so the sign-in's end can name the
 * other sites it left cookies on. For the chat whose card asked, the page is
 * watched from here on, and the app connects once it looks signed in.
 */
const startWebSignIn = base
  .input(
    z.object({
      /** The chat whose card asked for the sign-in, if one did. */
      chatId: ChatIdSchema.optional(),
      /** Whether the window is loading the app's sign-in page in the tab; false for a tab already on its site. */
      loadsSignIn: z.boolean(),
      slug: AppSlugSchema,
      tab: z.string(),
    }),
  )
  .handler(({ input }) => {
    const { chatId, loadsSignIn, slug, tab } = input;
    startSignInCookies(slug, tab, { loadsSignIn });
    if (chatId !== undefined) {
      connectOnceSignedIn({ chatId, slug, tab }).catch((error: unknown) => {
        // The workspace quit or stopped for good, and the card keeps Done.
        if (!isWorkspaceNotStarted(error)) {
          captureServerException(error);
        }
      });
    }
  });

/** Connects a web app as Done would once its page in `tab` looks signed in, for the card in `chatId`. */
async function connectOnceSignedIn(signIn: {
  chatId: ChatId;
  slug: z.output<typeof AppSlugSchema>;
  tab: string;
}): Promise<void> {
  const { slug } = signIn;
  // Watched afresh by the next run where the workspace's process ends.
  const isFinished = await againOnNextRun(() =>
    hostClient().internal.apps.siteSignInFinished(signIn),
  );
  if (!isFinished) {
    return;
  }
  const { app } = await againOnNextRun(() =>
    hostClient().internal.appStore.loadApp({ slug }),
  );
  if (app !== undefined) {
    await hostClient().internal.apps.signedInOnSite({
      cookieSites: await cookieSitesOf(slug, app.manifest),
      looksSignedIn: true,
      slug,
    });
  }
}

/** The other sites a web app's sign-in left cookies on, its sign-in now over; none for an app that connects directly. */
async function cookieSitesOf(
  slug: string,
  manifest: Parameters<typeof catalogEntryForApp>[1] & { signIn?: string },
) {
  if (manifest.type !== "web") {
    return [];
  }
  // The directory's addresses too, for an app set up before it named a
  // sign-in page.
  const entry = catalogEntryForApp(slug, manifest);
  return finishSignInCookies(
    slug,
    [manifest.url, manifest.signIn, entry?.home, entry?.signIn].filter(
      (address) => address !== undefined,
    ),
  );
}

/**
 * A web app's sign-in in the window's browser ended without connecting, as
 * by Not now on its card, so what was read as it started is let go.
 */
const stopWebSignIn = base
  .input(z.object({ slug: AppSlugSchema }))
  .handler(({ input }) => {
    dropSignInCookies(input.slug);
  });

/**
 * "Done signing in" on an app's site (`signedInOnSite`), told to the
 * workspace with the other sites a web app's sign-in left cookies on, which
 * only the browser here says.
 */
const markWebSignedIn = base
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    const loaded = await againOnNextRun(() =>
      hostClient().internal.appStore.loadApp({ slug: input.slug }),
    );
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const cookieSites = await cookieSitesOf(input.slug, loaded.app.manifest);
    await hostClient().internal.apps.signedInOnSite({ ...input, cookieSites });
  });

/**
 * The workspace's app of a service was removed, so the hosts the connect
 * banner offered it on are forgotten and the banner can offer it there again.
 */
const connectBannerServiceRemoved = base
  .input(z.object({ service: z.string().min(1) }))
  .handler(({ input }) => {
    const entry = getAppCatalog().find(({ slug }) => slug === input.service);
    if (entry !== undefined) {
      forgetConnectBannerHosts(
        connectBannerHostsOffering({ entry, hosts: readConnectBannerHosts() }),
      );
    }
  });

/**
 * The services whose row under Ready to set up the person closed on this
 * computer, which the Apps page leaves out of what it found here.
 */
const readyToSetUpClosed = base
  .output(z.array(z.string()))
  .handler(() => readReadyToSetUpClosed());

/**
 * Closes a service's row under Ready to set up for good: never offered again
 * for being found on this computer or in its browser.
 */
const closeReadyToSetUp = base
  .input(z.object({ service: z.string().min(1) }))
  .handler(({ input }) => {
    noteReadyToSetUpClosed(input.service);
  });

const execFileAsync = promisify(execFile);

/**
 * A press on a step's button: opens the page or the app the step names in
 * the directory. The window names only the step, never an address.
 */
const takeStep = base
  .input(z.object({ index: z.number(), slug: AppSlugSchema }))
  .handler(async ({ context, errors, input }) => {
    const loaded = await againOnNextRun(() =>
      hostClient().internal.appStore.loadApp({ slug: input.slug }),
    );
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest, name, slug } = loaded.app;
    const step = wayOfApp(slug, manifest, name)?.steps[input.index];
    const action = step?.action;
    if (step === undefined || action === undefined) {
      return;
    }
    if ("open" in action) {
      await openExternal(action.open);
    } else if ("openApp" in action && process.platform === "darwin") {
      await execFileAsync("/usr/bin/open", ["-b", action.openApp]);
      showStepBeside(action.openApp, step, {
        index: input.index,
        name,
        opener: getCallingWindow(context.webContentsId),
        slug,
      });
    }
  });

/** The card of steps that is up for a step taken in another app, with the app and the step. */
let stepsCard: undefined | { card: StepsWindow; index: number; slug: string };

/** Closes the card of steps beside the other app, for Cancel on the card in the window that waits on it. */
const closeStepsCard = base.handler(() => {
  stepsCard?.card.close();
});

/**
 * Puts the step's words beside the window of the app it was just opened in,
 * where the person takes it, until its check passes. Reading the steps is
 * what connects an app whose last step is done (`appSteps`), so the card
 * asking is what finishes the setup while the person is still in that app.
 */
function showStepBeside(
  bundleId: string,
  step: NonNullable<ReturnType<typeof wayOfApp>>["steps"][number],
  {
    index,
    name,
    opener,
    slug,
  }: {
    index: number;
    name: string;
    opener: BrowserWindow | null;
    slug: string;
  },
) {
  const title = `Connect ${name}`;
  const card = openStepsWindow(
    step.inApp ? { steps: step.inApp, title } : { line: step.text, title },
    {
      beside: { bundleId },
      onAction: (pressed) => {
        if (pressed === "back") {
          card?.close();
          focusAppWindow();
        }
      },
      onClosed: () => {
        if (stepsCard?.card === card) {
          stepsCard = undefined;
          publisher.publish("apps.steps-card-changed", null);
        }
      },
      opener,
      watch: async () => {
        // A step nothing can check is tried as done on each look, which
        // starts a server the person has let run. Only the app connecting
        // says it was.
        const states = await hostClient().internal.apps.appSteps({
          slug,
          timeoutMs: 60_000,
          ...(!step.check && { taken: [index] }),
        });
        const state = states?.find((each) => each.index === index);
        if (
          !states ||
          (state && (state.state !== "done" || step.check === undefined))
        ) {
          return undefined;
        }
        return {
          button: { action: "back", label: `Back to ${APP_NAME}` },
          // A connected app's list leaves out the steps that came before
          // it connected.
          done: state
            ? `Done. The next step is in ${APP_NAME}.`
            : `${name} is connected.`,
          ...(state && { isPartway: true }),
          title,
        };
      },
    },
  );
  if (card) {
    stepsCard = { card, index, slug };
    publisher.publish("apps.steps-card-changed", null);
  }
}

export const apps = {
  connectBannerAt,
  connectBannerFailed,
  connectBannerServiceRemoved,
  connectBannerShown,
  serviceAt,
  closeReadyToSetUp,
  closeStepsCard,
  fromBrowser,
  iconLooks,
  live,
  markWebSignedIn,
  measureIcons,
  onThisMac,
  openedOnThisMac,
  readyToSetUpClosed,
  siteNameAt,
  startWebSignIn,
  stopWebSignIn,
  takeStep,
};
