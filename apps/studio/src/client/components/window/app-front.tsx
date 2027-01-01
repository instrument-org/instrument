import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { type AppListItem as App } from "@instrument-org/workspace/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Spinner } from "@/client/components/ui/spinner";
import { AiAppAccounts } from "@/client/components/window/ai-app-accounts";
import { XAppAccounts } from "@/client/components/window/x-app-accounts";
import { AppCapabilities } from "@/client/components/window/app-capabilities";
import {
  AppAskBox,
  AppRecentChats,
  useAppRecentChats,
} from "@/client/components/window/app-ask";
import { AccountDialog } from "@/client/components/window/account-dialog";
import {
  AccountMark,
  accountName,
  isPlain,
} from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  type CatalogEntry,
  isUsableOnSite,
  siteHostOf,
} from "@/client/components/window/app-website";
import {
  furtherConnections,
  hasSeveral,
  hasWaysIn,
  keyTitle,
  withArticle,
} from "@/client/components/window/app-connection-words";
import {
  type AddingConnections,
  AppConnections,
  KeyEntry,
  offersLeft,
  useAddedSignIn,
  useAddingConnections,
} from "@/client/components/window/app-connections";
import {
  accountStanding,
  isSignedOut,
  needOf,
} from "@/client/components/window/app-standing";
import { useContentDrag } from "@/client/components/window/drag/content-drag";
import {
  AccountRow,
  AccountsCard,
  AddRow,
  AddRows,
  AskCard,
  FailureDetails,
  ThingsToDo,
} from "@/client/components/window/app-page-parts";
import { AppOffers } from "@/client/components/window/app-offers";
import { computerSettingsPlatform } from "@/client/components/window/app-website";
import { MacAppPermissions } from "@/client/components/window/mac-app-permissions";
import { PageSection } from "@/client/components/window/page-section";
import {
  CloudFolderRow,
  CommandLineRow,
  ConnectionsDialog,
  hasSiteToSignInTo,
  siteSignInHome,
  WebsiteRow,
} from "@/client/components/window/app-ways-in";
import {
  type CloudFolder,
  useCloudFolderLevel,
  useCloudFolders,
} from "@/client/components/window/use-cloud-folders";
import { AppMenuButton } from "@/client/components/window/app-menu";
import {
  AppStepsCard,
  AppThenSteps,
} from "@/client/components/window/app-steps-card";
import { AppKeys } from "@/client/components/window/app-keys";
import {
  accountWords,
  ADD_NAME_LABEL,
  canEditAccount,
  firstSignInDestination,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { firstConnectNeed } from "@/client/components/window/apps-home";
import {
  connectsDueAtom,
  signInsDueAtom,
  useConnectFromDirectory,
} from "@/client/components/window/use-connect-from-directory";
import { useSetUpThenSignIn } from "@/client/components/window/use-set-up-then-sign-in";
import {
  AppInspector,
  type InspectorReading,
} from "@/client/components/window/app-inspector";
import { useExtensionActions } from "@/client/components/window/browser-extensions";
import {
  ConnectControls,
  CHOOSE_FOLDER_COPY,
  localServerLine,
  bundledAppLine,
  SignInOnSite,
} from "@/client/components/window/connect-controls";
import {
  ExtensionAppSetUp,
  ExtensionSection,
  useExtensionApp,
} from "@/client/components/window/extension-app";
import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { isChatTab, isNewChatTab, sideOf } from "@/shared/window/tab-model";
import { useWindowTabs } from "@/client/components/window/window-tabs";
import { type PromptInputRef } from "@/client/components/prompt-input";
import {
  FixWithInstrumentButton,
  useFixConnection,
} from "@/client/components/window/fix-connection";
import { SignInWaitingLine } from "@/client/components/window/sign-in-button";
import {
  useSiteSignIn,
  useSiteSignIns,
} from "@/client/components/window/site-sign-in";
import { useTabSurface } from "@/client/components/window/tab-surface";
import { signInsWaitingAtom } from "@/client/components/window/use-sign-in-landing";
import { noteAppHomePage } from "@/client/hooks/use-browser-history";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { planOfApp } from "@/client/lib/ai-apps";
import { appMentionToken, splitAppMentions } from "@/client/lib/app-mention";
import { rpcClient } from "@/client/rpc/client";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { osConventions } from "@/client/lib/utils";
import { macAppPermission, privacyPaneForApp } from "@/client/lib/privacy-pane";
import { removeApp } from "@/client/lib/remove-app";
import { dayOfYear } from "@/client/lib/date-words";
import { toast } from "@/client/lib/toast";
import { ArrowBendDownRightIcon } from "@phosphor-icons/react/ArrowBendDownRight";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { UserIcon } from "@phosphor-icons/react/User";
import {
  SITE_SIGN_IN_WORDS,
  splitWay,
  UNNAMED_ACCOUNT,
} from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { withoutWww, APP_NAME_SLUG } from "@instrument-org/shared";
import { useAtom, useAtomValue, useStore } from "jotai";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useAppTest } from "@/client/components/window/use-app-test";

/**
 * An app's page, which is its front: a box to ask the app something, which
 * turns the tab into the chat, and the chats that named it, with the app
 * itself one labeled button away. Before it is connected, one card with the
 * one control that connects it, and no box. Connected, its accounts and a menu for what
 * it can do and for taking it away, and before any chat has named it, a few
 * requests to make of it, which a press puts in the box.
 */

export function AppFront({
  onToAccount,
  onToApps,
  reportsScreen = true,
  slug: opened,
}: {
  /** Puts the page at another account of its service in place of the one it was opened for, once that one is removed. */
  onToAccount?: (slug: string) => void;
  /** Back to the apps, as the host shows them: after the app is removed, or when there is none by that name. */
  onToApps: () => void;
  /** Whether the front tells the conversation it is the screen up; off inside a draft, which says that itself. */
  reportsScreen?: boolean;
  /** The app the page was opened for: any account of a service opens the service's one page, and any of an app's connections the app's. */
  slug: string;
}) {
  const openedFor = splitWay(opened).app;
  const { ask: askWindow, browser, openPage, openScreen } = useWindow();
  // A line asked here goes to the box beside the app's page in its group,
  // or opens its draft there.
  const groupTab = useGroupTab();
  const groupTabId = groupTab?.id;
  // Beside a chat or a new chat, that chat's own box is the place to ask,
  // and a line goes into it; beside anything else the page has its own box.
  const windowTabs = useWindowTabs();
  const beside =
    groupTabId === undefined ? undefined : windowTabs.besideOf(groupTabId);
  const boxTabId =
    groupTabId !== undefined &&
    (beside === undefined || !(isChatTab(beside) || isNewChatTab(beside)))
      ? groupTabId
      : undefined;
  const boxRef = useRef<PromptInputRef>(null);
  const ask = (line: string) => {
    askWindow(line, { from: groupTabId });
  };
  const list = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const all = [...(list.data?.apps ?? []), ...(list.data?.commandLines ?? [])];
  const openedApp = all.find((entry) => entry.slug === openedFor);
  // The service stays the page's once the account it was opened for is
  // removed, so the person stays on it with the accounts left.
  const [kept, setKept] = useState(openedApp?.service);
  if (openedApp?.service !== undefined && openedApp.service !== kept) {
    setKept(openedApp.service);
  }
  // Every account of the service here: each is its own app, and any of
  // them opens this one page, as the service's own slug does with none by it.
  const serviceOf =
    openedApp?.service ??
    kept ??
    (openedApp === undefined ? openedFor : undefined);
  const ofService = all.filter(
    (each) =>
      each === openedApp ||
      (serviceOf !== undefined && each.service === serviceOf),
  );
  const accounts = ofService.filter((each) => !givesSignIn(each));
  // The service's command line has a row of its own under the accounts, and
  // is what the page stands on where it is all that is connected.
  const command = ofService.find(
    (each) => givesSignIn(each) && each.status === "connected",
  );
  // The account the page stands for where one has to be (its menu, its
  // set-up card, its keys): the one it was opened for, unless that is an
  // account still being added beside a connected one.
  const app =
    openedApp !== undefined &&
    !isNewAccount(openedApp) &&
    !givesSignIn(openedApp)
      ? openedApp
      : (accounts.find((each) => each.connectedHere) ??
        command ??
        accounts.find((each) => each === openedApp) ??
        accounts[0]);
  const slug =
    app?.slug ??
    (openedApp !== undefined ? (openedApp.service ?? openedFor) : openedFor);
  // Once the account the page was opened for is gone, the page's address
  // names one still here, so the tab is titled by an app that exists.
  const isGone =
    list.data !== undefined && openedApp === undefined && app !== undefined;
  useEffect(() => {
    if (isGone) {
      onToAccount?.(slug);
    }
  }, [isGone, onToAccount, slug]);
  const recentChats = useAppRecentChats(
    ofService.length > 0 ? ofService.map((each) => each.slug) : [slug],
  );
  const openLink = useOpenExternalLink();
  const openMacApp = useMutation(
    rpcClient.mac.openApp.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t open the app", { cause: error });
      },
    }),
  );
  const catalog = useQuery(
    rpcClient.apps.live.catalog.experimental_liveOptions(),
  );
  // The directory's entry for the service, which a second account set up
  // beside the first (gmail-2) shares with it.
  const service = app?.service ?? serviceOf ?? slug;
  const entry = catalog.data?.find((candidate) => candidate.slug === service);
  const cloudFolders = useCloudFolders(service);
  const siteSignIns = useSiteSignIns();
  // Added as a Chrome extension (a password manager): what the page stands
  // on is the extension in this browser, not an app of the workspace.
  const extensionWay = app === undefined ? entry?.extension : undefined;
  const extensionApp = useExtensionApp(extensionWay?.storeId ?? "");
  const extensionActions = useExtensionActions();
  const addedExtension =
    extensionApp.kind === "added" ? extensionApp.extension : undefined;
  // A Chrome extension offered beside the way in (writing suggestions,
  // cash back): the page keeps its card and box, and adds a row for it.
  const browserExtension =
    extensionWay === undefined ? entry?.browserExtension : undefined;
  const browserExtensionApp = useExtensionApp(browserExtension?.storeId ?? "");
  const otherAccounts = accounts.filter((other) => other.slug !== slug);
  // Drawn as every other surface draws the app, the chip and the tab included.
  const drawn = useAppsBySlug().get(slug);
  // A page of several accounts is the service's, named as the directory
  // names it rather than after one account's app (Gmail 2).
  const name =
    accounts.length > 1 && entry !== undefined
      ? entry.name
      : (drawn?.name ?? slug);
  const site = drawn?.site;
  const icon = drawn?.icon;
  const home = app?.home ?? entry?.home ?? site;
  const isConnected = app?.connectedHere === true;
  // Worked on its own site in the window's browser: the site is the app, so
  // opening it is what the page leads with.
  const isWeb = app?.type === "web";
  // Every action the app lists, open to try, behind Show more on the
  // page's list of them and a look-up row's Run.
  const [isInspecting, setIsInspecting] = useState(false);
  // The action the list opens on, when a row's Run opened it.
  const [inspectingAction, setInspectingAction] = useState<string>();
  useModalBack(() => {
    setIsInspecting(false);
  }, isInspecting);
  // They are its direct connection's, whichever of its connections that is.
  const direct = (app ? [app, ...app.ways] : []).find(
    (each) =>
      each.status === "connected" &&
      (each.type === "mcp" || each.type === "mcp-local"),
  );
  const isBrowsable = direct !== undefined;
  const runsHere =
    direct?.type === "mcp-local" ||
    (direct?.type === "mcp" &&
      /^https?:\/\/(?:127\.|localhost|\[::1\])/.test(direct.endpoint));
  const [reading, setReading] = useState<InspectorReading>();
  const { askAgent, connect, isConnecting } = useConnectFromDirectory();
  const adding = useAddingConnections(name);
  // A Connect pressed off this page opened it to connect here
  // (`connectsDueAtom`). Taken from the store at once, so a second page of
  // the same service drawn in the window doesn't connect it again.
  const store = useStore();
  // A folder of the service's on this computer is the page's to offer first,
  // so the press only opens the page there.
  const offersFolder =
    app === undefined && cloudFolders !== undefined && cloudFolders.length > 0;
  const isConnectDue =
    useAtomValue(connectsDueAtom).has(entry?.slug ?? "") &&
    cloudFolders !== undefined;
  const connectDue = useEffectEvent(() => {
    const due =
      entry === undefined
        ? undefined
        : store.get(connectsDueAtom).get(entry.slug);
    if (entry === undefined || due === undefined) {
      return;
    }
    store.set(connectsDueAtom, (current) => {
      const next = new Map(current);
      next.delete(entry.slug);
      return next;
    });
    if (offersFolder && !due.another) {
      return;
    }
    connect(entry, due.another ? { another: true, opensPage: false } : {});
  });
  useEffect(() => {
    if (isConnectDue) {
      connectDue();
    }
  }, [isConnectDue]);
  const screen = {
    app: {
      name,
      ...(reading && isBrowsable
        ? {
            reading: {
              args: JSON.stringify(reading.args),
              title: reading.title,
              tool: reading.tool,
            },
          }
        : {}),
      slug,
      standing: isConnected ? "connected" : (app?.status ?? "not-set-up"),
    },
    screen: "apps" as const,
  };
  useTabSurface("view", reportsScreen ? screen : null);
  // Dragged, the icon is the app's address, held like any link.
  const iconDrag = useContentDrag({
    kind: "link",
    title: name,
    url: `${APP_NAME_SLUG}://app/${slug}`,
  });
  if (list.isPending || catalog.isPending || cloudFolders === undefined) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (!app && !entry) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <p>No app called “{slug}”.</p>
        <button className="underline" onClick={onToApps} type="button">
          Apps
        </button>
      </div>
    );
  }

  // One of the Mac's own apps, or the computer's settings: opened as an
  // app, on no site of its own.
  const settingsOf = entry && computerSettingsPlatform(entry);
  const macApp =
    settingsOf === "darwin"
      ? entry?.macBundleIds?.[0]
      : entry?.family === "apple"
        ? entry.interfaces.find((way) => way.format === "mac-app")?.bundleId
        : undefined;
  const domain =
    macApp !== undefined || settingsOf !== undefined
      ? undefined
      : home
        ? new URL(home).host
        : undefined;
  const examples = entry?.examples ?? [];

  // An AI signs in to its site and its plan in rows of their own.
  const plan = planOfApp({ service, slug });
  const isOnAiSite = plan !== undefined && (app === undefined || isWeb);
  // X searches on the Grok plan and is worked on its site, a row each.
  const xApp = app?.type === "web" && app.plan === "grok" ? app : undefined;
  // Every account of the service is a row once one of them is connected.
  const hasRows = accounts.some((each) => each.connectedHere);
  const rows =
    isOnAiSite || xApp
      ? otherAccounts
      : hasRows
        ? accounts.filter(
            (each) => each.slug !== slug || isConnected || asksForSignIn(each),
          )
        : otherAccounts;
  // Rows with nothing to sign in to: what each needs is a card under the rows.
  const toConnect = rows.filter(
    (each) => isNewAccount(each) && !takesSignIn(each),
  );
  const isRow = rows.some((each) => each.slug === slug);
  // What the foot of the rows can add to an account, each kind once.
  const settled = rows.filter((each) => !isNewAccount(each));
  const offered = settled
    .flatMap(offersLeft)
    .filter(
      ({ id }, index, offers) =>
        offers.findIndex((other) => other.id === id) === index,
    );
  const takesAnother = entry?.offersAnotherAccount === true;
  // The one account, connected, with no ways in of its own to show: its
  // standing is the line under the name, and its upkeep is the head's menu.
  const [onlyRow] = rows.length === 1 ? rows : [];
  const isOnlyAccount =
    onlyRow !== undefined &&
    onlyRow.slug === slug &&
    !isNewAccount(onlyRow) &&
    !hasWaysIn(onlyRow) &&
    // One that can have accounts beside it has a row as they would.
    !takesAnother;
  // Not connected yet: the card that connects it is what the page offers,
  // with no box to ask it.
  // A folder every chat may use is all a service worked on its site needs,
  // so signing in there is only another way in.
  const worksInFolder =
    isWeb &&
    !isConnected &&
    !isRow &&
    cloudFolders.some((folder) => folder.level === "allow");
  const isSettingUp = !(
    isConnected ||
    isOnAiSite ||
    isRow ||
    xApp ||
    worksInFolder
  );
  // A chat has nothing to ask a password manager, so its page has no box
  // and no requests, set up or not.
  const isAskable = extensionWay === undefined;
  // Two accounts or more, past any still being added: each row opens its
  // own, the head opens none.
  const added =
    isOnAiSite || xApp ? [] : accounts.filter((each) => !isNewAccount(each));
  const isSeveral = added.length > 1;
  const unnamed = accounts.filter(
    (each) => !isNewAccount(each) && accountWords(each, accounts).isUnnamed,
  );
  // Until the site beside a direct connection is signed in to, it opens from
  // the menu, and the foot of the rows offers the sign-in.
  const opensSites = Boolean(browser) && entry?.desktopAppOnly !== true;
  const isOpenInMenu =
    opensSites && isRow && app !== undefined && hasSiteToSignInTo(app);
  const withoutSite = opensSites
    ? settled.filter((each) => {
        const signIn = siteSignIns.get(each.slug);
        return (
          each.connectedHere &&
          hasSiteToSignInTo(each) &&
          (signIn === undefined || signIn.adopted === true)
        );
      })
    : [];
  // What a chip for the page names: the service where it has several accounts.
  const mention = { name, slug: isSeveral ? service : slug };
  // Its further connections, where its own is drawn another way than as a
  // row. While the page only asks for its own, those that need something: one
  // that was disconnected or never made here has no record.
  const further = app && !isRow ? furtherConnections(app) : [];
  const showsFurther = isSettingUp
    ? further.some(({ connection }) => connection !== undefined)
    : further.length > 0;
  // The connections whose keys get a section of their own: with several, each
  // key is replaced on its connection's row, unless there is more than one.
  const withKeys = (app ? [app, ...app.ways] : []).filter(
    (each) =>
      each.status === "connected" &&
      each.keys.length > (app && hasSeveral(app) ? 1 : 0),
  );
  // Remove leaves the page only with the service's last account.
  const onLastRemoved = accounts.length > 1 ? undefined : onToApps;
  // Puts a line in the box to edit and send, on the end of what it has, where
  // it goes in once however often it is pressed.
  const putInBox = (line: string) => {
    const box = boxRef.current;
    const token = appMentionToken(mention);
    if (!box) {
      ask(`${token}: ${line}`);
      return;
    }
    // The line goes after the box's own chip; with the chip taken out, the
    // app's goes in with the line.
    const hasChip = splitAppMentions(box.snapshot().prompt).some(
      (segment) =>
        segment.type === "app" &&
        (segment.app.slug === mention.slug ||
          accounts.some((each) => each.slug === segment.app.slug)),
    );
    box.startMessage(hasChip ? line : `${token} ${line}`);
  };
  const openHome = () => {
    if (macApp !== undefined) {
      openMacApp.mutate({ bundleId: macApp });
    } else if (settingsOf === "win32") {
      openLink("ms-settings:");
    } else if (home && browser) {
      noteAppHomePage(home);
      openPage(home);
    }
  };

  return (
    // The page is worked from its content, which the keys scroll.
    <div
      className="flex h-full min-h-0 flex-col overflow-y-auto scroll-fade-y px-8 pt-8 pb-10 outline-none"
      {...{ [FOLLOWS_SLIDE]: 672 }}
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-2xl">
        {/* No way back up to Apps here: the row above says where this is. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <span className="shrink-0" {...iconDrag}>
            <AppIcon icon={icon} name={name} plate site={site} size="xl" />
          </span>
          <div className="min-w-40 flex-1">
            <h1 className="truncate font-serif text-3xl leading-tight font-normal tracking-tight">
              {name}
            </h1>
            <p className="truncate text-[13px] leading-5 text-muted-foreground">
              {[
                settingsOf !== undefined
                  ? `On ${osConventions().thisComputer}`
                  : macApp !== undefined
                    ? ""
                    : extensionWay !== undefined && entry !== undefined
                      ? `Browser extension · ${entry.domain}`
                      : (domain ??
                        // A command has no address; its service's site says what it is.
                        (app?.type === "cli" ||
                        (app?.type === "mcp-local" && app.inApp)
                          ? (entry?.domain ?? "")
                          : // A server that is a download has its file's address.
                            app?.type === "mcp-local" &&
                              app.endpoint.startsWith("https://")
                            ? (entry?.domain ?? new URL(app.endpoint).host)
                            : app
                              ? app.endpoint
                              : "")),
                isOnlyAccount ? "Connected" : "",
              ]
                .filter((part) => part !== "")
                .join(" · ")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* Shown whether or not the app is connected, but for an AI,
              whose sign-in is the way to its site, and a direct connection
              whose site is not signed in to, where it is in the menu. */}
            {/* An extension's site is not where it is used: Open is its
              desktop app, where it has one this browser can reach. */}
            {extensionWay !== undefined ? (
              addedExtension?.desktopApp ? (
                <Button
                  className="text-foreground"
                  onClick={() => {
                    extensionActions.openDesktopApp(addedExtension);
                  }}
                  size="sm"
                  variant="outline"
                >
                  Open {addedExtension.desktopApp.name}
                </Button>
              ) : null
            ) : isSeveral || isOpenInMenu ? null : macApp !== undefined ||
              settingsOf !== undefined ||
              (home &&
                browser &&
                entry?.desktopAppOnly !== true &&
                (isConnected || !isOnAiSite)) ? (
              <Button
                className="text-foreground"
                onClick={openHome}
                size="sm"
                variant="outline"
              >
                Open {name}
              </Button>
            ) : null}
            {/* Of several accounts, each has its own menu on its row, and
              this one would act on the first alone. */}
            {app && !isSeveral ? (
              <AppMenuButton
                app={app}
                name={name}
                opens={
                  isOpenInMenu
                    ? { label: `Open ${name}`, run: openHome }
                    : undefined
                }
                scope={isOnlyAccount ? "all" : "page"}
                {...(onLastRemoved && { onRemoved: onLastRemoved })}
              />
            ) : null}
          </div>
        </div>
        {/* What the app is, in full: its row on the Apps page cuts it. */}
        {entry?.tagline ? (
          <p className="mt-4 text-[15px] leading-6 text-foreground/80">
            {entry.tagline}
          </p>
        ) : null}

        {plan ? (
          <AiAppAccounts
            app={app}
            entrySlug={service}
            name={name}
            provider={plan}
            slug={slug}
          />
        ) : null}

        {xApp ? (
          <XAppAccounts
            app={xApp}
            entrySlug={service}
            name={name}
            slug={slug}
          />
        ) : null}

        {extensionWay !== undefined ? (
          <ExtensionAppSetUp
            name={name}
            standing={extensionApp}
            storeId={extensionWay.storeId}
          />
        ) : isSettingUp ? (
          app?.type === "cli" || app?.status === "needs-steps" ? (
            <AppStepsCard
              name={name}
              onAskInstrument={() => {
                askAgent(`Connect ${appMentionToken({ name, slug })}`);
              }}
              reconnect={app.neverConnected !== true}
              slug={slug}
            />
          ) : (
            <AppSetUp
              app={app}
              cloudFolders={cloudFolders}
              entry={entry}
              foldersToChoose={list.data?.foldersToChoose ?? []}
              isConnectingHere={isConnecting}
              name={name}
              slug={slug}
            />
          )
        ) : null}

        {!isSettingUp && app && app.status === "connected" ? (
          <AppThenSteps name={name} slug={app.slug} />
        ) : null}

        {!isSettingUp && app?.type === "mcp-local" && app.bundled ? (
          <MacAppPermissions slug={app.slug} />
        ) : null}

        {app && showsFurther ? (
          <AccountsCard>
            <div className="py-2">
              <AppConnections app={app} name={name} />
            </div>
          </AccountsCard>
        ) : null}

        {/* What it is good for, before it is connected and there is a box to
          ask it. */}
        {isSettingUp && isAskable && examples.length > 0 ? (
          <div className="mt-8">
            <PageSection title="Try asking">
              <ul className="flex flex-col gap-1.5 pt-2">
                {examples.map((example) => (
                  <li
                    className="flex gap-1.5 text-[13px] leading-5 text-muted-foreground"
                    key={example}
                  >
                    <ArrowBendDownRightIcon className="mt-0.5 size-3.5 shrink-0" />
                    {example}
                  </li>
                ))}
              </ul>
            </PageSection>
          </div>
        ) : null}

        {(rows.length > 0 && !isOnlyAccount) || command !== undefined ? (
          <AccountsCard>
            {rows.map((each) =>
              isNewAccount(each) && takesSignIn(each) ? (
                <NewAccountRow app={each} key={each.slug} name={name} />
              ) : (
                <AppAccountRow
                  adding={adding}
                  app={each}
                  canEdit={canEditAccount(each, entry)}
                  key={each.slug}
                  name={name}
                  connectedAt={
                    unnamed.length > 1
                      ? each.connection?.connectedAt
                      : undefined
                  }
                  isUnnamed={unnamed.includes(each)}
                  onOpen={
                    isSeveral && each.home !== undefined && browser
                      ? () => {
                          if (each.home !== undefined) {
                            noteAppHomePage(each.home);
                            openPage(each.home);
                          }
                        }
                      : undefined
                  }
                  onRemoved={onLastRemoved}
                />
              ),
            )}
            {command?.type === "cli" ? <CommandLineRow app={command} /> : null}
            {withoutSite.length > 0 || offered.length > 0 || takesAnother ? (
              <AddRows>
                <SiteSignInRow
                  accounts={withoutSite}
                  isSeveral={isSeveral}
                  name={name}
                  unnamed={unnamed}
                />
                {offered.map((offer) => (
                  <AddConnectionRow
                    accounts={settled}
                    adding={adding}
                    key={offer.id}
                    offer={offer}
                    unnamed={unnamed}
                  />
                ))}
                {takesAnother ? (
                  <AddRow
                    disabled={isConnecting}
                    onClick={() => {
                      // The new account's row starts its sign-in beside the page.
                      connect(entry, { another: true, opensPage: false });
                    }}
                  >
                    Add another account
                  </AddRow>
                ) : null}
              </AddRows>
            ) : null}
          </AccountsCard>
        ) : null}

        {toConnect.map((each) => {
          const title =
            accountName(each) ??
            accountWords(each, accounts).title ??
            each.name;
          return each.type === "cli" || each.status === "needs-steps" ? (
            <AppStepsCard
              key={each.slug}
              name={title}
              onAskInstrument={() => {
                askAgent(
                  `Connect ${appMentionToken({ name: title, slug: each.slug })}`,
                );
              }}
              slug={each.slug}
            />
          ) : (
            <AppSetUp
              app={each}
              cloudFolders={[]}
              entry={entry}
              foldersToChoose={list.data?.foldersToChoose ?? []}
              isConnectingHere={false}
              key={each.slug}
              name={title}
              slug={each.slug}
            />
          );
        })}

        {/* Before anything is set up, the card itself offers the folder. */}
        {cloudFolders.length > 0 && app ? (
          <AccountsCard>
            {cloudFolders.map((folder) => (
              <CloudFolderRow folder={folder} key={folder.path} />
            ))}
            {worksInFolder ? <WebsiteRow name={name} slug={slug} /> : null}
          </AccountsCard>
        ) : null}

        {boxTabId === undefined || isSettingUp ? null : (
          <div className="mt-8">
            <AppAskBox
              inputRef={boxRef}
              name={mention.name}
              slug={mention.slug}
              tabId={boxTabId}
            />
          </div>
        )}

        {/* The lines are for a first ask of a connected app: once the app
          has chats, they are what to come back to. */}
        {!isAskable ? null : recentChats.length > 0 ? (
          <div className="mt-8">
            <AppRecentChats chats={recentChats} onOpen={openScreen} />
          </div>
        ) : isSettingUp ? null : (
          <ThingsToDo lines={examples} onPick={putInBox} />
        )}

        {entry?.offers === undefined ? null : (
          <AppOffers kinds={entry.offers.kinds} title={entry.offers.title} />
        )}

        {direct !== undefined && !isSettingUp && entry?.offers === undefined ? (
          <div className="mt-8">
            <PageSection title="What Instrument can do">
              <AppCapabilities
                hasDetails={false}
                name={name}
                onMore={() => {
                  setIsInspecting(true);
                }}
                onPick={(item) => {
                  putInBox(item.label);
                }}
                onRun={(item) => {
                  setInspectingAction(item.name);
                  setIsInspecting(true);
                }}
                shown={4}
                slug={direct.slug}
              />
            </PageSection>
          </div>
        ) : null}

        {browserExtension === undefined ? null : (
          <ExtensionSection
            description={browserExtension.description}
            name={name}
            standing={browserExtensionApp}
            storeId={browserExtension.storeId}
          />
        )}

        {withKeys.map((each) => (
          <div className="mt-8" key={each.slug}>
            <AppKeys
              hosts={each.credentialHosts ?? []}
              keys={each.keys}
              name={name}
              origin={each.credentialOrigin}
              slug={each.slug}
            />
          </div>
        ))}

        {direct !== undefined ? (
          <Dialog
            onOpenChange={(isOpen) => {
              setIsInspecting(isOpen);
              if (!isOpen) {
                setReading(undefined);
                setInspectingAction(undefined);
              }
            }}
            open={isInspecting}
          >
            <DialogContent
              className="flex h-full flex-col"
              maxHeight={inspectingAction === undefined ? "40rem" : "46rem"}
              maxWidth={inspectingAction === undefined ? "48rem" : "72rem"}
            >
              <DialogHeader>
                <DialogTitle>What Instrument can do in {name}</DialogTitle>
              </DialogHeader>
              {inspectingAction === undefined ? (
                <div className="min-h-0 flex-1 overflow-y-auto scroll-fade-y">
                  <AppCapabilities
                    name={name}
                    onPick={(item) => {
                      setInspectingAction(item.name);
                    }}
                    slug={direct.slug}
                  />
                </div>
              ) : (
                <>
                  <button
                    className="inline-flex items-center gap-2.5 self-start text-[13px] text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setInspectingAction(undefined);
                      setReading(undefined);
                    }}
                    type="button"
                  >
                    <span className="grid size-4 place-items-center">
                      <CaretLeftIcon className="size-3.5" />
                    </span>
                    Back
                  </button>
                  <AppInspector
                    initialAction={inspectingAction}
                    name={name}
                    onReading={setReading}
                    runsHere={runsHere}
                    slug={direct.slug}
                  />
                </>
              )}
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
    </div>
  );
}

/** Whether an app is a command line connected for the sign-in it has. */
function givesSignIn(app: App): boolean {
  return app.type === "cli" && app.givesSignIn;
}

/** Whether what an app waits for is a sign-in, which its row can offer. */
function asksForSignIn(app: App): boolean {
  return (
    app.status === "needs-sign-in" ||
    (app.status === "declined" &&
      (app.type === "web" || (app.type !== "cli" && app.authKind === "oauth")))
  );
}

/**
 * Whether an account is still being added: set up, as Add another account
 * does, and never connected on any computer since. Its row stands in for it
 * until its sign-in lands.
 */
function isNewAccount(app: App): boolean {
  return app.neverConnected === true && !app.connectedHere;
}

/** Whether an app connects by a sign-in, on its site or through OAuth. */
function takesSignIn(app: App): boolean {
  return app.type === "web" || (app.type !== "cli" && app.authKind === "oauth");
}

/**
 * Takes the sign-in a Connect press left due for an account
 * (`signInsDueAtom`) off once the row has started it, or at once where the
 * row has nothing to start it with: left, it would start whenever the page
 * next draws the set-up card, as when Remove disconnects the account
 * before it goes.
 */
function useDueSignIn(slug: string, startsHere: boolean) {
  const [signInsDue, setSignInsDue] = useAtom(signInsDueAtom);
  const due = signInsDue.get(slug);
  const settle = () => {
    setSignInsDue((current) => {
      if (!current.has(slug)) {
        return current;
      }
      const next = new Map(current);
      next.delete(slug);
      return next;
    });
  };
  const isStranded = due !== undefined && !startsHere;
  useEffect(() => {
    if (!isStranded) {
      return;
    }
    setSignInsDue((current) => {
      const next = new Map(current);
      next.delete(slug);
      return next;
    });
  }, [isStranded, setSignInsDue, slug]);
  return { due: startsHere ? due : undefined, settle };
}

/** What an account's row and the menus that list it go by. */
function accountTitle(app: App, isUnnamed: boolean): string {
  return isUnnamed ? UNNAMED_ACCOUNT : (accountName(app) ?? app.name);
}

/**
 * An account's mark at the start of its row: the dashed circle for one nobody
 * has named, and nothing, in the mark's room, for one marked with none.
 */
function AccountLead({ app, isUnnamed }: { app: App; isUnnamed: boolean }) {
  return isPlain(app.look) ? (
    <span className="size-7 shrink-0" />
  ) : isUnnamed && !app.look.isChosen ? (
    <UnnamedMark />
  ) : (
    <AccountMark
      face={{ label: accountTitle(app, isUnnamed), look: app.look }}
      size={28}
    />
  );
}

/**
 * One account of the app's service, on one row: whose it is, the connections
 * that work, and one button, which opens it or else mends what stopped. Its
 * menu has the rest, its connections in a dialog of their own.
 */
function AppAccountRow({
  adding,
  app,
  canEdit,
  connectedAt,
  isUnnamed,
  name,
  onOpen,
  onRemoved,
}: {
  adding: AddingConnections;
  app: App;
  /** Whether the account has a name and mark to edit (`canEditAccount`). */
  canEdit: boolean;
  /** When it connected, for a row that nothing else tells from another's. */
  connectedAt: number | undefined;
  /** Whether nobody has named it while the service has another account. */
  isUnnamed: boolean;
  name: string;
  /** Opens the account's own address, for a service with several. */
  onOpen: (() => void) | undefined;
  onRemoved: (() => void) | undefined;
}) {
  const { isWarning, line, mends } = accountStanding(app, name);
  const need = mends && needOf(mends);
  const { due, settle } = useDueSignIn(
    app.slug,
    need === "sign-in" && mends === app,
  );
  const addedSignIn = useAddedSignIn(app, name);
  const site = useSiteSignIn({ askedIn: undefined, name, slug: app.slug });
  // Until the site beside a direct connection is signed in to, Open is in
  // the menu.
  const isOpenInMenu = hasSiteToSignInTo(app);
  const signInsWaiting = useAtomValue(signInsWaitingAtom);
  // A sign-in under way, wherever it was pressed, shows on the row.
  const waiting = [app, ...app.ways].find(
    (each) => each.status !== "connected" && signInsWaiting.has(each.slug),
  );
  const waitingIn = signInsWaiting.get(waiting?.slug ?? "")?.where;
  const signsIn = waiting ?? (need === "sign-in" ? mends : undefined);
  const isOnSite =
    site.isWaiting &&
    (app.type === "web"
      ? app.status !== "connected"
      : siteSignInHome(app) !== undefined);
  const isSigningIn = waitingIn !== undefined || isOnSite;
  const test = useAppTest(name);
  const title = accountTitle(app, isUnnamed);
  const [isEditing, setIsEditing] = useState(false);
  const [isShowingConnections, setIsShowingConnections] = useState(false);
  const edit = () => {
    setIsEditing(true);
  };
  const showConnections = () => {
    setIsShowingConnections(true);
  };
  const mark = <AccountLead app={app} isUnnamed={isUnnamed} />;
  // The account itself, where the person calls it something else.
  const account = app.look.name === undefined ? undefined : app.account;
  const connectedOn =
    isUnnamed && mends === undefined && connectedAt !== undefined
      ? `Connected ${dayOfYear(connectedAt, Date.now(), { month: "long" })}`
      : undefined;
  const isKeyOpen =
    adding.keyEntry !== undefined &&
    splitWay(adding.keyEntry.slug).app === app.slug;
  const control =
    addedSignIn.controls ??
    (signsIn !== undefined ? (
      <ConnectControls
        key={signsIn.slug}
        kind={signsIn.type === "web" ? "web" : "sign-in"}
        label={
          isSignedOut(signsIn) ? "Sign in again" : SITE_SIGN_IN_WORDS.signIn
        }
        name={name}
        onStarted={settle}
        primary={false}
        slug={signsIn.slug}
        startsIn={signsIn === app ? due : undefined}
      />
    ) : isOnSite ? (
      <>
        <Button onClick={site.cancel} size="sm" variant="ghost-muted">
          Cancel
        </Button>
        {site.isOnScreen ? null : (
          <Button onClick={site.open} size="sm" variant="ghost-muted">
            Show page
          </Button>
        )}
        <Button
          className="text-foreground"
          disabled={site.isDonePending}
          onClick={site.done}
          size="sm"
          variant="outline"
        >
          {SITE_SIGN_IN_WORDS.done}
        </Button>
      </>
    ) : mends !== undefined && need === "test" ? (
      <Button
        className="text-foreground"
        disabled={test.isPending}
        onClick={() => {
          test.mutate({ slug: mends.slug });
        }}
        size="sm"
        variant="outline"
      >
        {test.isPending ? "Trying…" : "Try again"}
      </Button>
    ) : mends !== undefined && need === "key" ? (
      isKeyOpen ? null : (
        <Button
          className="text-foreground"
          onClick={() => {
            adding.giveKey(mends.slug, "first");
          }}
          size="sm"
          variant="outline"
        >
          {mends.keys.some(({ isSaved }) => !isSaved)
            ? "Add key"
            : "Replace key"}
        </Button>
      )
    ) : onOpen && !isOpenInMenu ? (
      <Button
        className="text-foreground"
        onClick={onOpen}
        size="sm"
        variant="outline"
      >
        Open
      </Button>
    ) : null);
  return (
    <div>
      <AccountDialog
        app={app}
        onOpenChange={setIsEditing}
        open={isEditing}
        serviceIcon={app.icon}
        serviceSite={app.site}
      />
      <ConnectionsDialog
        adding={adding}
        app={app}
        lead={mark}
        name={name}
        onOpenChange={setIsShowingConnections}
        open={isShowingConnections}
        title={title}
      />
      <AccountRow
        end={
          <>
            {control}
            <AppMenuButton
              app={app}
              name={title}
              onConnections={hasWaysIn(app) ? showConnections : undefined}
              opens={
                onOpen && isOpenInMenu
                  ? { label: `Open ${name}`, run: onOpen }
                  : undefined
              }
              scope="account"
              {...(onRemoved && { onRemoved })}
            />
          </>
        }
        isWarning={isWarning && !isSigningIn}
        // Pressing the mark or the name edits the account.
        lead={
          canEdit ? (
            <button
              aria-label="Edit account"
              className="cursor-default rounded-full hover:opacity-80"
              onClick={edit}
              tabIndex={-1}
              type="button"
            >
              {mark}
            </button>
          ) : (
            mark
          )
        }
        line={
          waitingIn !== undefined ? (
            <SignInWaitingLine where={waitingIn} />
          ) : isOnSite ? (
            `Sign in on the ${name} page that opened`
          ) : (
            <>
              {account === undefined ? "" : `${account} · `}
              {connectedOn ?? line}
              {isUnnamed && canEdit ? (
                <>
                  {" · "}
                  <Button
                    className="font-normal"
                    onClick={edit}
                    variant="inline-link"
                  >
                    {ADD_NAME_LABEL}
                  </Button>
                </>
              ) : null}
              {addedSignIn.isFailed && mends === undefined ? (
                <>
                  {" · "}
                  <Button
                    className="font-normal"
                    onClick={showConnections}
                    variant="inline-link"
                  >
                    Couldn’t add direct connection
                  </Button>
                </>
              ) : null}
            </>
          )
        }
        title={
          canEdit ? (
            <button
              className="max-w-full cursor-default truncate"
              onClick={edit}
              type="button"
            >
              {title}
            </button>
          ) : (
            title
          )
        }
      />
      {mends !== undefined && need === "go-ahead" ? (
        <div className="pr-5 pb-4 pl-15">
          <ConnectControls
            kind="run"
            name={name}
            primary={false}
            {...(mends.type === "mcp-local" &&
              !mends.bundled && { runs: mends.runs })}
            slug={mends.slug}
          />
        </div>
      ) : null}
      {isKeyOpen ? <KeyEntry adding={adding} app={app} name={name} /> : null}
    </div>
  );
}

/**
 * Adds a connection to an account, at the foot of the accounts: a direct one
 * by its sign-in, or a key. With several accounts, a menu asks which.
 */
function AddConnectionRow({
  accounts,
  adding,
  offer: { adds, id, keyName, kind },
  unnamed,
}: {
  accounts: App[];
  adding: AddingConnections;
  offer: App["offers"][number];
  unnamed: App[];
}) {
  const signInsDue = useAtomValue(signInsDueAtom);
  const signInsWaiting = useAtomValue(signInsWaitingAtom);
  const without = accounts.flatMap((app) => {
    const offer = offersLeft(app).find((each) => each.id === id);
    const slug = `${app.slug}.${id}`;
    return offer === undefined ||
      signInsDue.has(slug) ||
      signInsWaiting.has(slug)
      ? []
      : [{ app, offer }];
  });
  const add = ({ app, offer }: (typeof without)[number]) => {
    if (offer.kind === "key") {
      adding.addKey(app, offer);
    } else {
      adding.addSignIn(app, offer, firstSignInDestination(app));
    }
  };
  const words = {
    children:
      kind === "key"
        ? `Add ${keyTitle({ ...(keyName !== undefined && { keyName }) }, { isInSentence: true })}`
        : "Add direct connection",
    hint: kind === "key" ? adds : "Works without opening a tab",
  };
  const [only] = without;
  if (only === undefined) {
    return null;
  }
  if (accounts.length === 1) {
    return (
      <AddRow
        {...words}
        disabled={adding.isAdding}
        onClick={() => {
          add(only);
        }}
      />
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <AddRow {...words} disabled={adding.isAdding} />
      </DropdownMenuTrigger>
      {/* Its marks line up under the row's words. */}
      <DropdownMenuContent align="start" alignOffset={52} className="min-w-56">
        {without.map((each) => {
          const isUnnamed = unnamed.includes(each.app);
          return (
            <DropdownMenuItem
              className="gap-2.5"
              key={each.app.slug}
              onSelect={() => {
                add(each);
              }}
            >
              <AccountLead app={each.app} isUnnamed={isUnnamed} />
              <span className="truncate">
                {accountTitle(each.app, isUnnamed)}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Offers the site of an account that connects directly, at the foot of the
 * accounts: what the account can do without, so it says what it is for. With
 * several accounts it names the one it is for, or a menu asks which.
 */
function SiteSignInRow({
  accounts,
  isSeveral,
  name,
  unnamed,
}: {
  /** Those whose site can be signed in to. */
  accounts: App[];
  /** Whether the service has more than one account. */
  isSeveral: boolean;
  name: string;
  unnamed: App[];
}) {
  const [only] = accounts;
  if (only === undefined) {
    return null;
  }
  const hint = `Optional, to open ${name} in Instrument`;
  if (accounts.length === 1) {
    return (
      <SiteSignInFor app={only} name={name}>
        {(site) => (
          <AddRow
            disabled={!site.canOpen}
            hint={
              isSeveral
                ? `For ${accountTitle(only, unnamed.includes(only))}`
                : hint
            }
            onClick={site.open}
          >
            {SITE_SIGN_IN_LABEL}
          </AddRow>
        )}
      </SiteSignInFor>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <AddRow hint={hint}>{SITE_SIGN_IN_LABEL}</AddRow>
      </DropdownMenuTrigger>
      {/* Its marks line up under the row's words. */}
      <DropdownMenuContent align="start" alignOffset={52} className="min-w-56">
        {accounts.map((app) => {
          const isUnnamed = unnamed.includes(app);
          return (
            <SiteSignInFor app={app} key={app.slug} name={name}>
              {(site) => (
                <DropdownMenuItem
                  className="gap-2.5"
                  disabled={!site.canOpen}
                  onSelect={site.open}
                >
                  <AccountLead app={app} isUnnamed={isUnnamed} />
                  <span className="truncate">
                    {accountTitle(app, isUnnamed)}
                  </span>
                </DropdownMenuItem>
              )}
            </SiteSignInFor>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SITE_SIGN_IN_LABEL = "Sign in to the website";

/** One account's sign-in on its site, which opens beside the page. */
function SiteSignInFor({
  app,
  children,
  name,
}: {
  app: App;
  children: (site: ReturnType<typeof useSiteSignIn>) => ReactNode;
  name: string;
}) {
  const groupTab = useGroupTab();
  return children(
    useSiteSignIn({
      askedIn: undefined,
      beside: groupTab?.id,
      name,
      slug: app.slug,
    }),
  );
}

/**
 * An account being added from the page: a placeholder row whose sign-in
 * opens beside the page, on the other side of its tab group, as soon as
 * the account is here. Cancel takes the account away, and its sign-in page
 * with it; once the sign-in lands the account has a row of its own. A web
 * account waits on the person's word, so its row has Done, as the bar over
 * the sign-in page does, for as long as the account is new: closing the
 * sign-in page ends only the tab's mark, and Sign in opens it again.
 */
function NewAccountRow({ app, name }: { app: App; name: string }) {
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
  const isWeb = app.type === "web";
  const site = useSiteSignIn({
    askedIn: undefined,
    beside: groupTab?.id,
    name,
    slug: app.slug,
  });
  const signInTab = useSiteSignIns().get(app.slug)?.tab;
  const waitingIn = useAtomValue(signInsWaitingAtom).get(app.slug)?.where;
  const { due, settle } = useDueSignIn(app.slug, true);
  const startDue = isWeb && due !== undefined && site.canOpen;
  const startNow = useEffectEvent(() => {
    site.open();
    settle();
  });
  useEffect(() => {
    if (startDue) {
      startNow();
    }
  }, [startDue]);
  const remove = useMutation({
    mutationFn: removeApp,
    onError: (error) => {
      toast.error("Couldn’t cancel adding the account", { cause: error });
    },
  });
  // Which side the sign-in page is on, when it is across from this page.
  const tabs = windowTabs.allTabs;
  const pageTab = tabs.find((tab) => tab.id === groupTab?.id);
  const signInPage = tabs.find((tab) => tab.id === signInTab);
  const across =
    pageTab !== undefined &&
    signInPage !== undefined &&
    pageTab.group === signInPage.group &&
    sideOf(pageTab) !== sideOf(signInPage)
      ? sideOf(signInPage) === 1
        ? "right"
        : "left"
      : undefined;
  const cancel = (
    <Button
      disabled={remove.isPending}
      onClick={() => {
        settle();
        if (signInTab !== undefined) {
          windowTabs.close(signInTab);
        }
        remove.mutate({ slug: app.slug });
      }}
      size="sm"
      variant="ghost-muted"
    >
      Cancel
    </Button>
  );
  return (
    <AccountRow
      end={
        isWeb ? (
          <>
            {cancel}
            {site.isWaiting ? null : (
              <Button
                disabled={!site.canOpen}
                onClick={site.open}
                size="sm"
                variant="ghost-muted"
              >
                {SITE_SIGN_IN_WORDS.signIn}
              </Button>
            )}
            <Button
              className="text-foreground"
              disabled={site.isDonePending}
              onClick={site.done}
              size="sm"
              variant="outline"
            >
              {SITE_SIGN_IN_WORDS.done}
            </Button>
          </>
        ) : (
          <>
            {/* While it waits, its own Cancel stops the sign-in, to start again. */}
            {waitingIn === undefined ? cancel : null}
            <ConnectControls
              kind="sign-in"
              name={name}
              onStarted={settle}
              primary={false}
              slug={app.slug}
              startsIn={due}
            />
          </>
        )
      }
      lead={<UnnamedMark />}
      line={
        waitingIn !== undefined ? (
          <SignInWaitingLine where={waitingIn} />
        ) : site.isWaiting ? (
          across === undefined ? (
            `Sign in on the ${name} page that opened`
          ) : (
            `Sign in on the ${across}`
          )
        ) : isWeb ? (
          `Signed in? Press ${SITE_SIGN_IN_WORDS.done}.`
        ) : (
          "Not signed in yet"
        )
      }
      title="New account"
    />
  );
}

/** The dashed circle of an account nobody has named, or one still being added. */
function UnnamedMark() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-dashed border-muted-foreground/50 text-muted-foreground">
      <UserIcon className="size-3.5" />
    </span>
  );
}

/**
 * What connecting an app still takes: one card with the one thing to press,
 * a key's field or a server's go-ahead under it where that is what it wants,
 * and Instrument beside another try once one failed.
 */
function AppSetUp({
  app,
  cloudFolders,
  entry,
  foldersToChoose,
  isConnectingHere,
  name,
  slug,
}: {
  app: Exclude<App, { type: "cli" }> | undefined;
  /** The folders the service keeps in step on this computer. */
  cloudFolders: CloudFolder[];
  entry: CatalogEntry | undefined;
  /** The Mac apps whose folder connecting has the person choose (`AppList`). */
  foldersToChoose: readonly string[];
  /** The page's own Connect running, as one pressed off the page runs it. */
  isConnectingHere: boolean;
  name: string;
  slug: string;
}) {
  const {
    askAgent,
    connect,
    isConnecting: isConnectPressed,
  } = useConnectFromDirectory();
  // Until the set-up answers, whatever it has written so far (an app
  // waiting on macOS's go-ahead) offers nothing to press.
  const isConnecting = isConnectPressed || isConnectingHere;
  const { openScreen } = useWindow();
  // One of the Mac's own apps or the computer's settings, not set up yet.
  const isMacApp =
    entry !== undefined &&
    (computerSettingsPlatform(entry) !== undefined ||
      (entry.family === "apple" &&
        entry.interfaces.some((way) => way.format === "mac-app")));
  const test = useAppTest(name);
  const openPrivacySettings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  const { fix } = useFixConnection({
    name,
    slug,
    updatedAt: app?.connection?.updatedAt,
  });
  const site = useSiteSignIn({ askedIn: undefined, name, slug });
  const waitingIn = useAtomValue(signInsWaitingAtom).get(slug)?.where;
  const isWeb = app?.type === "web";
  const isBundled = app?.type === "mcp-local" && app.bundled;
  const asksForFolder = isBundled
    ? app.asksForFolder
    : app === undefined && isMacApp && foldersToChoose.includes(entry.slug);
  const asksMacos = isBundled
    ? app.asksMacos
    : app === undefined && isMacApp && entry.asksMacos === true;
  const isFailed = app?.status === "failed";
  const failure = isFailed
    ? app.connection?.ended === "refused"
      ? "refused"
      : "failed"
    : undefined;
  const several = (app?.keys.length ?? 0) > 1;
  // What the service calls its key, such as "token".
  const keyName =
    (app?.type === "web" ? undefined : app?.keyHelp?.keyName) ?? "key";
  // Never connected on this computer, or skipped on a chat's card: what it
  // takes is asked for at once, with nothing to try again.
  const isUntested = app?.status === "untested" || app?.status === "declined";
  const firstNeed = isUntested ? firstConnectNeed(app) : undefined;
  // A test that failed with a key stored may be the key, which nobody but the
  // person can replace, so it can be pasted again as well as tried again.
  const rejectedKey =
    isFailed && !isWeb && app.authKind !== "none" && app.authKind !== "oauth";
  const keyRefused = rejectedKey && app.connection?.keyRefused === true;
  const signInKind =
    app === undefined
      ? entry?.signInKind
      : isWeb
        ? "web"
        : asksForSignIn(app) ||
            firstNeed === "sign-in" ||
            (isFailed && app.authKind === "oauth" && !app.hasCredential)
          ? "sign-in"
          : undefined;
  const { controls } = useSetUpThenSignIn({
    app,
    entrySlug: entry?.slug ?? slug,
    failure,
    fix,
    kind: signInKind ?? "sign-in",
    name,
    onNeedsAgent: () => {
      askAgent(`Connect ${appMentionToken({ name, slug })}`);
    },
    slug,
  });
  const isAi = entry?.category === "ai";
  // A service the directory lists a key for beside its sign-in: the card
  // offers the key under its line, and from the key the sign-in back, until
  // the app first connects. An app that connected is reached the same way on
  // every computer it is on, so it stays as it is.
  const keyWay = entry?.keyWay;
  const isOnKey =
    app !== undefined &&
    app.type !== "web" &&
    app.authKind !== "oauth" &&
    app.authKind !== "none";
  const canSwitch =
    keyWay !== undefined &&
    (app === undefined ||
      (app.neverConnected === true &&
        (app.type === "api" || app.type === "mcp")));
  const theKey = keyWay ? withArticle(keyWay.keyName) : "";
  const switchWay = useMutation(
    rpcClient.workspace.apps.switchWay.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t set up ${name}`, { cause: error });
      },
    }),
  );
  const setUpOnWay = useMutation(
    rpcClient.workspace.apps.setUp.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t set up ${name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "agent") {
          askAgent(`Connect ${appMentionToken({ name, slug })}`);
        } else if (result.slug !== slug) {
          openScreen(`/apps/${result.slug}`);
        }
      },
    }),
  );
  const isSwitching = switchWay.isPending || setUpOnWay.isPending;
  const { allow } = useCloudFolderLevel();
  // The app is added on its site, which waits on no sign-in, so the folder
  // alone makes it one of the person's.
  const allowFolder = useMutation({
    mutationFn: async (service: string) => {
      await allow(cloudFolders);
      return rpcClient.workspace.apps.setUp.call({
        add: true,
        slug: service,
        way: "site",
      });
    },
    onError: (error) => {
      toast.error(`Couldn’t set up ${name}`, { cause: error });
    },
    onSuccess: (result) => {
      if (result.kind === "set-up" && result.slug !== slug) {
        openScreen(`/apps/${result.slug}`);
      }
    },
  });
  const chooseKey = () => {
    if (app) {
      switchWay.mutate({ slug, to: "token" });
    } else if (entry) {
      setUpOnWay.mutate({ way: "token", slug: entry.slug });
    }
  };
  // A sign-in that failed leaves the key as the likely way in, so it is the
  // button to press rather than a link.
  const keyAfterFailure = canSwitch && !isOnKey && failure !== undefined;
  const asksForKey =
    app?.status === "needs-key" || rejectedKey || firstNeed === "key";
  const asksGoAhead =
    app?.status === "needs-approval" || firstNeed === "go-ahead";
  // A website is signed in to on its own pages, so the line names them.
  const signsInOn =
    signInKind === "web"
      ? (entry?.domain ??
        withoutWww(URL.parse(app?.home ?? "")?.hostname ?? ""))
      : undefined;
  const gets = isAi
    ? "Search your past chats and saved memories."
    : signsInOn
      ? `Sign in on ${signsInOn} to use ${name} in your chats.`
      : `Use ${name} in your chats.`;

  const title = !app
    ? isAi
      ? `Sign in to ${name}`
      : `Connect ${name}`
    : isFailed
      ? keyRefused
        ? `${name} didn’t accept the ${several ? `${keyName}s` : keyName}`
        : asksMacos
          ? macAppPermission(name).need
          : `${name} didn’t connect`
      : asksForKey
        ? several
          ? `Add ${keyName}s from ${name}`
          : keyName === "key"
            ? `Add a key from ${name}`
            : `Add ${withArticle(name)} ${keyName}`
        : asksGoAhead && !isBundled
          ? `Allow ${name} to run on ${osConventions().thisComputer}`
          : app.status === "stale"
            ? `${name} changed since it last connected`
            : signInKind === "web" ||
                firstNeed === "sign-in" ||
                // A Mac app has nothing to sign in to: macOS asks about it.
                (app.connection?.error && !isBundled)
              ? `Sign in to ${name}`
              : `Connect ${name}`;
  const elsewhere =
    app?.elsewhere ??
    app?.ways.find((each) => each.elsewhere !== undefined)?.elsewhere;
  // Before anything is set up, a server that runs on this computer is named
  // on the card, which makes its Connect the go-ahead to run it.
  const localServer = app === undefined ? entry?.localServer : undefined;
  const line =
    localServer !== undefined ? (
      localServerLine(localServer)
    ) : waitingIn !== undefined ? (
      <SignInWaitingLine where={waitingIn} />
    ) : site.isWaiting ? (
      `Sign in on the ${name} page that opened, then press Done.`
    ) : keyRefused ? (
      several ? (
        `Copy the ${keyName}s again and paste them here, or let Instrument take a look.`
      ) : (
        `Copy the ${keyName} again and paste it here, or let Instrument take a look.`
      )
    ) : keyAfterFailure ? (
      failure === "refused" ? (
        `${name} won’t let Instrument sign in, but you can still connect with ${theKey}.`
      ) : (
        `Try again, or connect with ${theKey}.`
      )
    ) : failure === "refused" ? (
      `${name} won’t let Instrument connect directly, but it can look for another way.`
    ) : isFailed && asksMacos ? (
      `${macAppPermission(name).turnOn}, then try again.`
    ) : isFailed && !isBundled ? (
      "Try again, or let Instrument look for another way."
    ) : isFailed ? (
      "Try connecting it again."
    ) : app?.status === "stale" ? undefined : elsewhere !== undefined ? (
      // "Connected on Sam's MacBook Air as sam@example.com."
      `${elsewhere.charAt(0).toUpperCase()}${elsewhere.slice(1)}.`
    ) : app !== undefined && isUsableOnSite(app) ? (
      `Chats use ${siteHostOf(app)} until you sign in again.`
    ) : app?.status === "needs-sign-in" &&
      app.connection?.connectedAt !== undefined ? (
      `You’ve been signed out of ${name}.`
    ) : asksForFolder ? (
      CHOOSE_FOLDER_COPY
    ) : asksMacos || (entry && computerSettingsPlatform(entry) === "win32") ? (
      bundledAppLine(name, asksMacos)
    ) : (
      gets
    );
  // Before anything is set up, the ways beside the sign-in are listed under
  // the card, the key among them.
  const otherWays = app === undefined ? (entry?.otherWays ?? []) : [];
  const switchLink =
    canSwitch &&
    otherWays.length === 0 &&
    !keyAfterFailure &&
    !isConnecting &&
    waitingIn === undefined ? (
      <div>
        <button
          className="text-[13px] leading-6 text-muted-foreground underline decoration-border underline-offset-4 not-disabled:hover:text-foreground disabled:opacity-50"
          disabled={isSwitching}
          onClick={() => {
            if (isOnKey) {
              switchWay.mutate({ slug, to: "sign-in" });
            } else {
              chooseKey();
            }
          }}
          type="button"
        >
          {isOnKey ? "Sign in instead" : `Use ${theKey} instead`}
        </button>
      </div>
    ) : null;
  const fixButton = <FixWithInstrumentButton onClick={fix} />;
  const tryAgain = (
    <Button
      className={rejectedKey ? "text-foreground" : undefined}
      disabled={test.isPending}
      onClick={() => {
        test.mutate({ slug });
      }}
      size="sm"
      variant={rejectedKey ? "outline" : "brand"}
    >
      {isUntested
        ? test.isPending
          ? "Connecting…"
          : "Connect"
        : test.isPending
          ? "Trying…"
          : "Try again"}
    </Button>
  );
  const runs =
    app !== undefined && asksGoAhead ? (
      <ConnectControls
        kind="run"
        {...(isBundled && { label: "Connect" })}
        name={name}
        runs={app.type === "mcp-local" && !app.bundled ? app.runs : undefined}
        slug={slug}
      />
    ) : undefined;
  // A folder already on this computer needs no sign-in, so it is offered
  // first, with the way the card would lead with under it.
  if (app === undefined && entry !== undefined && cloudFolders.length > 0) {
    return (
      <>
        <AskCard
          end={
            <Button
              disabled={isConnecting || allowFolder.isPending}
              onClick={() => {
                allowFolder.mutate(entry.slug);
              }}
              size="sm"
              variant="brand"
            >
              {cloudFolders.every((folder) => folder.level === "allow")
                ? "Connect"
                : "Allow"}
            </Button>
          }
          line={`Use your ${name} files in your chats without signing in.`}
          title={`Use the ${
            cloudFolders.length === 1
              ? `${cloudFolders[0]?.name ?? name} folder`
              : `${name} folders`
          } on ${osConventions().thisComputer}`}
        />
        <OtherWays
          disabled={isConnecting || isSwitching || allowFolder.isPending}
          onChoose={(way) => {
            if (way === "first") {
              connect(entry);
            } else if (way === "agent") {
              askAgent(`Connect ${appMentionToken({ name, slug })}`);
            } else {
              setUpOnWay.mutate({ slug: entry.slug, way });
            }
          }}
          ways={[
            {
              id: "first",
              label:
                signInKind === "web"
                  ? "Use the website"
                  : signInKind === "sign-in"
                    ? `Sign in to ${name}`
                    : `Connect ${name}`,
              line: gets,
            },
            ...otherWays,
          ]}
        />
      </>
    );
  }
  return (
    <>
      <AskCard
        end={
          isConnecting ? (
            <Button disabled size="sm" variant="brand">
              Connecting…
            </Button>
          ) : keyAfterFailure ? (
            <div className="flex items-center gap-1.5">
              <ConnectControls
                kind="sign-in"
                label="Try again"
                name={name}
                primary={false}
                slug={slug}
              />
              <Button
                disabled={isSwitching}
                onClick={chooseKey}
                size="sm"
                variant="brand"
              >
                Use {theKey}
              </Button>
            </div>
          ) : signInKind !== undefined ? (
            controls
          ) : asksForKey ? (
            <SignInOnSite name={name} slug={slug} />
          ) : isBundled && runs ? (
            runs
          ) : isBundled && isFailed ? (
            <div className="flex items-center gap-1.5">
              {asksMacos ? (
                <Button
                  onClick={() => {
                    openPrivacySettings.mutate({
                      pane: privacyPaneForApp(name),
                    });
                  }}
                  size="sm"
                  variant="outline"
                >
                  {/* oxlint-disable-next-line studio/no-os-words -- a Mac app's page shows only on a Mac */}
                  Open System Settings
                </Button>
              ) : null}
              <ConnectControls
                kind="run"
                label="Try again"
                name={name}
                slug={slug}
              />
            </div>
          ) : runs ? undefined : app ? (
            <div className="flex items-center gap-1.5">
              {isFailed ? fixButton : null}
              {tryAgain}
            </div>
          ) : entry ? (
            <Button
              onClick={() => {
                connect(
                  entry,
                  localServer === undefined
                    ? {}
                    : { allowedToRun: localServer.runs },
                );
              }}
              size="sm"
              variant="brand"
            >
              Connect
            </Button>
          ) : undefined
        }
        line={
          switchLink ? (
            <>
              {line}
              {switchLink}
            </>
          ) : (
            line
          )
        }
        title={title}
      >
        {asksForKey ? (
          <ConnectControls
            alongside={
              rejectedKey ? (
                <>
                  {tryAgain}
                  {fixButton}
                </>
              ) : undefined
            }
            kind="key"
            name={name}
            slug={slug}
          />
        ) : runs && !isBundled ? (
          runs
        ) : isFailed && app.connection?.error ? (
          <FailureDetails error={app.connection.error} />
        ) : null}
      </AskCard>
      {otherWays.length > 0 && entry ? (
        <OtherWays
          disabled={isConnecting || isSwitching}
          onChoose={(way) => {
            if (way === "agent") {
              askAgent(`Connect ${appMentionToken({ name, slug })}`);
            } else {
              setUpOnWay.mutate({ slug: entry.slug, way });
            }
          }}
          ways={otherWays}
        />
      ) : null}
    </>
  );
}

/**
 * The ways to connect a service besides the one its card offers, a row
 * each, pressed anywhere.
 */
function OtherWays({
  disabled,
  onChoose,
  ways,
}: {
  disabled: boolean;
  onChoose: (way: string) => void;
  ways: { id: string; label: string; line?: string }[];
}) {
  return (
    <section className="mt-6">
      <h2 className="px-1 text-[13px] leading-5 font-medium text-muted-foreground">
        Other ways to connect
      </h2>
      <div className="mt-2 divide-y divide-border rounded-2xl border border-border bg-card">
        {ways.map((way) => (
          <button
            className="flex w-full items-center gap-3 px-5 py-3 text-left first:rounded-t-2xl last:rounded-b-2xl not-disabled:hover:bg-muted/50 disabled:opacity-50"
            disabled={disabled}
            key={way.id}
            onClick={() => {
              onChoose(way.id);
            }}
            type="button"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{way.label}</span>
              {way.line === undefined ? null : (
                <span className="block text-[13px] leading-5 text-muted-foreground">
                  {way.line}
                </span>
              )}
            </span>
            <CaretRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </section>
  );
}
