import { useDecisionModelAvailable } from "@/client/hooks/use-decision";
import { FieldKeys } from "@/client/components/field-keys";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Skeleton } from "@/client/components/ui/skeleton";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  appCategoryGroups,
  appsPartLabel,
  type AppsPart,
} from "@/client/components/window/apps-parts";
import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  type ReadyFrom,
  type ReadyService,
  readyShownFirst,
  readyToSetUp,
} from "@/client/components/window/ready-to-set-up";
import { useConnectFromDirectory } from "@/client/components/window/use-connect-from-directory";
import { AppContextMenu } from "@/client/components/window/app-menu";
import { pressShortcut } from "@/client/components/window/drag/press-bookmark";
import { PageSection } from "@/client/components/window/page-section";
import {
  websiteOfApp,
  websiteOfService,
} from "@/client/components/window/app-website";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { useFindTarget } from "@/client/hooks/use-find-target";
import {
  useOpenGestures,
  useShowOpenMenu,
} from "@/client/hooks/use-open-target";
import { hasNoPlan, planOfApp } from "@/client/lib/ai-apps";
import { leaveField } from "@/client/lib/keyboard-home";
import { SubscriptionMark } from "@/client/components/setup/steps/choose-ai";
import { CONNECT_PLANS } from "@/client/lib/connect-copy";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  APP_CATEGORIES,
  type AppCategory,
  directoryByUse,
  searchDirectory,
} from "@instrument-org/shared/app-directory";
import { APP_NAME } from "@instrument-org/shared";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ComponentProps,
  type ReactNode,
  useDeferredValue,
  useRef,
  useState,
} from "react";

type App = RPCOutput["apps"]["list"]["apps"][number];
type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];

/**
 * A search this long that names no service by its words is asked of the
 * decision model for the services it means.
 */
const MEANING_MIN_LENGTH = 3;

const TWO_COLUMNS = "grid grid-cols-1 gap-3 @xl/apps:grid-cols-2";
const THREE_COLUMNS =
  "grid grid-cols-1 gap-3 @lg/apps:grid-cols-2 @4xl/apps:grid-cols-3";
/** The category cards: two across, three where the page is wide. */
const CARD_COLUMNS = "grid grid-cols-2 gap-3 @4xl/apps:grid-cols-3";

/** The AIs first in their category, in the order most people would look for them. */
const AI_ORDER = ["chatgpt", "gemini", "claude", "grok", "microsoft-copilot"];
function aiOrder(slug: string) {
  const at = AI_ORDER.indexOf(slug);
  return at === -1 ? AI_ORDER.length : at;
}

/** The words of the band shown while no AI plan is connected. */
const AI_BAND = {
  button: "Set up",
  line: `Access all your chats and use your existing plan to power ${APP_NAME}.`,
  title: "Use ChatGPT, Claude or Grok in Instrument",
};

/** How many of the person's own apps their line shows where the page is wide, and where it is not. */
const OWN_SHOWN_WIDE = 8;
const OWN_SHOWN = 5;
/** How many services ready to set up the first page shows. */
const READY_SHOWN = 3;
/** How many icons a category's card leads with. */
const CARD_ICONS = 4;

/** How many tiles hold the directory's place while it is on its way. */
const SKELETONS_SHOWN = 12;
/** How many tiles hold the related services' place while the model is asked: one row. */
const RELATED_SKELETONS = 2;

/** Where services ready to set up were found, in the order their lists come. */
const READY_FROM: ReadyFrom[] = ["computer", "browser"];

/** Where a service ready to set up was found, as its row and its list's heading say it. */
function readyFromLabel(from: ReadyFrom): string {
  switch (from) {
    case "browser": {
      return "In this browser";
    }
    case "computer": {
      return `On this ${osConventions().computerKind}`;
    }
  }
}

/**
 * The Apps place's new tab. Its first page is the apps this workspace
 * reaches on one line, the services found here that are ready to set up,
 * and the directory as a card per category, under a band about AI plans
 * while none is connected. A category, everything ready to set up and the
 * person's own apps are each a page of their own (`part`). A search on any
 * of them is of every app and takes the page's place. A tile opens the
 * app's website where it has one (`websiteOfApp`, `websiteOfService`), with
 * the app's page, which is where connecting happens, as Manage in its menu;
 * one with no website opens its page.
 *
 * Opening an app or a part is the host's to do: the tab moves there.
 */
export function AppsHome({
  onOpenApp,
  onOpenPart,
  part,
}: {
  onOpenApp: (slug: string) => void;
  onOpenPart: (part: AppsPart) => void;
  part?: AppsPart | undefined;
}) {
  const { ask } = useWindow();
  // What is asked here opens its draft beside the page.
  const from = useGroupTab()?.id;
  const {
    catalog: catalogData,
    categories,
    inCategory,
    list: listData,
    listed,
    mineOf,
    more,
    own,
  } = useDirectory();
  const [query, setQuery] = useState("");

  // The field answers every key at once; the tiles follow a beat behind
  // when a keystroke's render would hold the next one up.
  const typed = useDeferredValue(query.trim());
  const matches = typed === "" ? more : searchDirectory(listed, typed);
  // The workspace's own apps the words name, less those a service's tiles
  // already show: one no service lists is found here or nowhere.
  const matchedOwn =
    typed === ""
      ? []
      : searchOwn(own, typed).filter(
          (app) => !matches.some((entry) => entry.slug === app.service),
        );
  const isFound = matches.length > 0 || matchedOwn.length > 0;
  // A search the words don't answer ("text my mom") goes to the decision
  // model once the typing settles. Its place at the foot of the results is
  // held from the first key that asks, so what it finds lands where nothing
  // is to be pressed and moves nothing that is.
  // Read once a search is typed, so a workspace no model can answer for
  // never holds a "Related" place that only empties.
  const canAskMeaning = useDecisionModelAvailable(typed !== "");
  const asksMeaning =
    canAskMeaning === true && typed.length >= MEANING_MIN_LENGTH && !isFound;
  const settled = useDebouncedValue(typed, 300);
  const byMeaning = useQuery(
    rpcClient.apps.catalogByMeaning.queryOptions({
      enabled: asksMeaning && settled === typed,
      input: { query: settled },
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const shownSlugs = new Set(matches.map((entry) => entry.slug));
  const answered = asksMeaning && settled === typed && byMeaning.isFetched;
  const meant = answered
    ? (byMeaning.data ?? []).filter((entry) => !shownSlugs.has(entry.slug))
    : [];
  const connectTyped = () => {
    ask(`Connect ${typed}`, { from });
    setQuery("");
  };
  const { connect } = useConnectFromDirectory();
  const { close, ready } = useReadyToSetUp({
    isListRead: listData !== undefined,
    listed,
    mineOf,
  });
  // The AIs whose plan chats here can run on, for the band shown while none
  // is connected.
  const plans = useConnectedPlans();
  const planApps = more
    .filter((entry) => planOfApp(entry) !== undefined)
    .toSorted((a, b) => aiOrder(a.slug) - aiOrder(b.slug));
  const tileFor = (entry: CatalogEntry) => (
    <CatalogTile
      entry={entry}
      key={entry.slug}
      mine={mineOf(entry)}
      onOpen={onOpenApp}
    />
  );
  // A search lays a service already here out account by account.
  const searchTileFor = (entry: CatalogEntry) => {
    const mine = mineOf(entry);
    return mine.length === 0 ? (
      tileFor(entry)
    ) : (
      <AccountTiles
        apps={mine}
        entry={entry}
        key={entry.slug}
        onConnectAnother={() => {
          connect(entry, { another: true });
        }}
        onOpen={onOpenApp}
      />
    );
  };
  const readyRowFor = (service: ReadyService<CatalogEntry>, line: string) => (
    <ReadyRow
      key={service.entry.slug}
      line={line}
      onClose={() => {
        close(service.entry.slug);
      }}
      onOpen={() => {
        onOpenApp(service.entry.slug);
      }}
      onSetUp={() => {
        connect(service.entry);
      }}
      service={service}
    />
  );

  // The first page, unsearched, built apart from the search's results.
  const firstPage = (
    <>
      {hasNoPlan(plans) && planApps.length > 0 ? (
        <AiBand apps={planApps} onOpenApp={onOpenApp} />
      ) : null}
      {listData === undefined ? (
        <PageSection title={appsPartLabel("yours")}>
          <OwnLineSkeleton />
        </PageSection>
      ) : own.length > 0 ? (
        <OwnLine
          onOpenAll={() => {
            onOpenPart("yours");
          }}
          onOpenApp={onOpenApp}
          own={own}
        />
      ) : null}
      {ready.length > 0 ? (
        <PageSection
          more={
            ready.length > READY_SHOWN
              ? {
                  label: `All ${ready.length}`,
                  onPress: () => {
                    onOpenPart("ready");
                  },
                }
              : undefined
          }
          title={appsPartLabel("ready")}
        >
          <ReadyList>
            {readyShownFirst(ready, READY_SHOWN).map((service) =>
              readyRowFor(service, readyFromLabel(service.from)),
            )}
          </ReadyList>
        </PageSection>
      ) : null}
      {catalogData === undefined ? (
        <TileSkeletons />
      ) : (
        <PageSection title="All apps">
          {appCategoryGroups(categories).map((group, index) => (
            <div key={group.label ?? "shared"}>
              {group.label ? (
                <h3
                  className={cn(
                    "mb-2 text-xs text-muted-foreground",
                    index > 0 && "mt-4",
                  )}
                >
                  {group.label}
                </h3>
              ) : null}
              <div className={CARD_COLUMNS}>
                {group.categories.map((id) => (
                  <CategoryCard
                    entries={inCategory(id)}
                    key={id}
                    label={appsPartLabel(id)}
                    onOpen={() => {
                      onOpenPart(id);
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </PageSection>
      )}
    </>
  );

  // A part of the page, as a page of its own.
  const partPage =
    part === undefined ? null : part === "ready" ? (
      READY_FROM.map((where) => {
        const found = ready.filter((service) => service.from === where);
        return found.length === 0 ? null : (
          <PageSection key={where} title={readyFromLabel(where)}>
            <ReadyList>
              {found.map((service) =>
                readyRowFor(service, service.entry.tagline),
              )}
            </ReadyList>
          </PageSection>
        );
      })
    ) : part === "yours" ? (
      <div className={THREE_COLUMNS}>
        {ownTiles(own).map(({ app, count }) => (
          <OwnTile
            app={app}
            count={count}
            key={app.slug}
            onOpen={() => {
              onOpenApp(app.slug);
            }}
          />
        ))}
      </div>
    ) : catalogData === undefined ? (
      <TileSkeletons columns={3} />
    ) : (
      <div className={THREE_COLUMNS}>{inCategory(part).map(tileFor)}</div>
    );

  const pageRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  // The head has reached the top and the page scrolls beneath it.
  const [isStuck, setIsStuck] = useState(false);
  const followScroll = () => {
    const page = pageRef.current;
    const head = headRef.current;
    if (!page || !head) {
      return;
    }
    setIsStuck(
      page.scrollTop > 0 &&
        head.getBoundingClientRect().top <=
          page.getBoundingClientRect().top + 1,
    );
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useFindTarget({
    anchor: searchRef,
    openFind: () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    },
  });

  return (
    <div
      className="@container/apps h-full min-h-0 overflow-y-auto outline-none scroll-fade-none"
      data-find-surface
      // The search takes the keyboard as the page comes up, since finding an
      // app is what the page is for; the page itself is where the keyboard
      // goes back to, so the arrow keys scroll it and no app looks chosen.
      data-keyboard-home
      onScroll={followScroll}
      ref={pageRef}
      tabIndex={-1}
    >
      {/* A centered column and head with room around it. */}
      <div className="mx-auto w-full max-w-5xl px-10 pt-12 pb-20">
        <header className="max-w-xl">
          <h1 className="font-serif text-3xl leading-tight font-normal tracking-tight text-brand-600 dark:text-brand-300">
            {part === undefined ? "Apps" : appsPartLabel(part)}
          </h1>
          {part === undefined && listData !== undefined && own.length === 0 ? (
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              Connect the apps you use, and Instrument can work in them for you.
            </p>
          ) : null}
        </header>

        {/* Stays at the top as the page scrolls, over the page's own surface. */}
        <div
          className="sticky top-0 z-10 -mx-3 mt-3 bg-background px-3 pt-4 pb-3"
          ref={headRef}
        >
          <form
            className="group/search group/field relative"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed !== "" && !isFound) {
                connectTyped();
              }
            }}
          >
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground group-focus-within/search:text-foreground" />
            {/* The cards' surface and edge, a size up since it leads the
                page, with the brand's green as its focus. */}
            <input
              aria-label="Search apps"
              autoFocus
              ref={searchRef}
              className="h-11 w-full rounded-xl border-0 bg-card pr-24 pl-11 text-[15px] shadow-xs transition-shadow outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-brand-500/30 dark:bg-input/30"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") {
                  return;
                }
                // Clears the search, then hands the keyboard to the page.
                event.preventDefault();
                event.stopPropagation();
                if (query === "") {
                  leaveField(event.currentTarget);
                } else {
                  setQuery("");
                }
              }}
              placeholder={
                more.length > 0 ? `Search ${more.length} apps` : "Search apps"
              }
              value={query}
            />
            {query === "" ? <FieldKeys className="right-4" /> : null}
          </form>
          {/* Laid over the page below the head, so showing it moves
              nothing: a fade the page scrolls under. */}
          {isStuck ? (
            <div className="pointer-events-none absolute inset-x-0 top-full h-4 bg-linear-to-b from-background" />
          ) : null}
        </div>

        <div className="mt-4 space-y-10">
          {typed === "" ? (
            (partPage ?? firstPage)
          ) : catalogData === undefined ? (
            <TileSkeletons />
          ) : (
            <div className="space-y-6">
              {isFound ? (
                <div className={TWO_COLUMNS}>
                  {matchedOwn.map((app) => (
                    <OwnTile
                      app={app}
                      count={1}
                      key={app.slug}
                      onOpen={() => {
                        onOpenApp(app.slug);
                      }}
                    />
                  ))}
                  {matches.map(searchTileFor)}
                </div>
              ) : null}
              {asksMeaning && !(answered && meant.length === 0) ? (
                answered ? (
                  <div
                    className={cn(
                      TWO_COLUMNS,
                      "animate-in duration-200 fade-in-0",
                    )}
                  >
                    {meant.map(searchTileFor)}
                  </div>
                ) : (
                  <TileSkeletons count={RELATED_SKELETONS} />
                )
              ) : // A service the words name exactly, listed or already
              // yours, is the one meant, so the way to ask for one that isn't
              // listed would only offer it a second time.
              namesOne(matches, typed) || namesOne(own, typed) ? null : (
                <div className={TWO_COLUMNS}>
                  <UnlistedTile name={typed} onConnect={connectTyped} />
                </div>
              )}
              {meant.length > 0 ? (
                <div className={TWO_COLUMNS}>
                  <UnlistedTile name={typed} onConnect={connectTyped} />
                </div>
              ) : null}
            </div>
          )}
        </div>

        {listData && listData.invalid.length > 0 ? (
          <div className="mt-10">
            <PageSection title="Broken">
              <div className="divide-y divide-border rounded-xl bg-card shadow-xs">
                {listData.invalid.map((entry) => (
                  <div className="flex items-center gap-3 p-4" key={entry.slug}>
                    <AppIcon />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {entry.slug}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {entry.message}
                      </span>
                    </span>
                    <Button
                      className="text-foreground"
                      onClick={() => {
                        ask(
                          `Fix the ${entry.slug} app; its manifest is broken`,
                          { from },
                        );
                      }}
                      size="sm"
                      variant="outline"
                    >
                      Fix with Instrument
                    </Button>
                  </div>
                ))}
              </div>
            </PageSection>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** No apps, one array for every service with none. */
const NO_APPS: App[] = [];

/**
 * The workspace's apps and the directory, as the page reads them. A hook's
 * answer is fixed for the page that reads it, so the React Compiler keeps
 * the page's tiles across its renders. Worked out in the page, among the
 * hooks that follow, the compiler keeps none of it.
 */
function useDirectory() {
  // The data alone: a query's own result is a new object on every render.
  const list = useQuery(
    rpcClient.apps.live.list.experimental_liveOptions(),
  ).data;
  const catalog = useQuery(
    rpcClient.apps.live.catalog.experimental_liveOptions(),
  ).data;
  // One that never connected is the service's page's alone, so its rows and
  // tiles keep offering the service.
  const apps = (list?.apps ?? NO_APPS).filter(
    (app) => app.neverConnected !== true,
  );
  // Connected first, since theirs are the fronts worth opening; the ones
  // still being set up follow, each saying what it waits for.
  const own = [
    ...apps.filter((app) => app.status === "connected"),
    ...apps.filter((app) => app.status !== "connected"),
  ];
  // An app of the workspace's is this service when the directory says it
  // is, whatever its slug, so a second account set up beside the first
  // (gmail-2 beside gmail) is the same service.
  const byService = new Map<string, App[]>();
  for (const app of own) {
    if (app.service !== undefined) {
      byService.set(app.service, [...(byService.get(app.service) ?? []), app]);
    }
  }
  const mineOf = (entry: CatalogEntry) => byService.get(entry.slug) ?? NO_APPS;
  // Every service the directory lists stays in its place, the ones already
  // here included, so a search finds an app whoever forgot it was set up;
  // most used first, and the documentation servers and the like left out
  // until a search names one.
  const listed = catalog ?? NO_ENTRIES;
  const more = directoryByUse(listed);
  // Each category's services, most used first, the AIs in their own order.
  const byCategory = new Map<AppCategory, CatalogEntry[]>();
  for (const entry of more) {
    byCategory.set(entry.category, [
      ...(byCategory.get(entry.category) ?? []),
      entry,
    ]);
  }
  byCategory.set(
    "ai",
    (byCategory.get("ai") ?? []).toSorted(
      (a, b) => aiOrder(a.slug) - aiOrder(b.slug),
    ),
  );
  const inCategory = (id: AppCategory) => byCategory.get(id) ?? NO_ENTRIES;
  const categories = APP_CATEGORIES.map(({ id }) => id).filter(
    (id) => inCategory(id).length > 0,
  );
  return {
    catalog,
    categories,
    inCategory,
    list,
    listed,
    mineOf,
    more,
    own,
  };
}

/** No directory entries, one array while the directory is on its way. */
const NO_ENTRIES: CatalogEntry[] = [];

/**
 * The directory's services the person uses in the in-app browser and has not
 * set up, most recently used first. Read once the workspace's apps are, so a
 * service already here never shows before going.
 */
function useFromBrowser(
  listed: CatalogEntry[],
  mineOf: (entry: CatalogEntry) => App[],
  isListRead: boolean,
): CatalogEntry[] {
  const used = useQuery(
    rpcClient.apps.fromBrowser.queryOptions({ enabled: isListRead }),
  ).data;
  return (used ?? []).flatMap(({ slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0 ? [] : [entry];
  });
}

/**
 * The directory's services whose app for macOS is installed here and that
 * are not set up, most used first, each with that app's icon where it has
 * one. Read once the workspace's apps are, so a service already here never
 * shows before going; empty off macOS.
 */
function useOnThisMac(
  listed: CatalogEntry[],
  mineOf: (entry: CatalogEntry) => App[],
  isListRead: boolean,
): { entry: CatalogEntry; icon: string | undefined }[] {
  const installed = useQuery(
    rpcClient.apps.onThisMac.queryOptions({
      enabled: isListRead,
      staleTime: Number.POSITIVE_INFINITY,
    }),
  ).data;
  return (installed ?? []).flatMap(({ icon, slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0
      ? []
      : [{ entry, icon }];
  });
}

/**
 * The services ready to set up (`readyToSetUp`): installed on this
 * computer or used in this browser, less the ones whose
 * row the person closed here. Closing one takes it
 * off at once and tells main, which keeps it away for good on this computer.
 */
function useReadyToSetUp({
  isListRead,
  listed,
  mineOf,
}: {
  isListRead: boolean;
  listed: CatalogEntry[];
  mineOf: (entry: CatalogEntry) => App[];
}) {
  const fromBrowser = useFromBrowser(listed, mineOf, isListRead);
  const onThisComputer = useOnThisMac(listed, mineOf, isListRead);
  const queryClient = useQueryClient();
  const closedOptions = rpcClient.apps.readyToSetUpClosed.queryOptions();
  const closed = useQuery(closedOptions).data;
  const closeRow = useMutation(
    rpcClient.apps.closeReadyToSetUp.mutationOptions(),
  );
  return {
    close: (service: string) => {
      queryClient.setQueryData(closedOptions.queryKey, (was) => [
        ...(was ?? []),
        service,
      ]);
      closeRow.mutate({ service });
    },
    // Nothing found here is offered before what was closed is known, so a
    // closed row never shows on its way out.
    ready: readyToSetUp({
      closed: closed ?? [],
      fromBrowser: closed === undefined ? [] : fromBrowser,
      onThisComputer: closed === undefined ? [] : onThisComputer,
    }),
  };
}

/**
 * The band over the first page while no AI plan is connected: the AIs whose
 * plan chats here can run on, and a quiet button whose menu goes to each
 * one's own page, where signing in happens.
 */
function AiBand({
  apps,
  onOpenApp,
}: {
  apps: CatalogEntry[];
  onOpenApp: (slug: string) => void;
}) {
  const iconOf = (entry: CatalogEntry, className: string) => (
    <AppIcon
      className={className}
      icon={entry.icon}
      key={entry.slug}
      name={entry.name}
      site={`https://${entry.domain}`}
    />
  );
  return (
    <section className="flex items-center gap-3.5 rounded-2xl bg-card px-4 py-3.5 shadow-xs">
      <span className="flex shrink-0 -space-x-2.5">
        {apps.flatMap((entry) => {
          const plan = planOfApp(entry);
          return plan === undefined
            ? []
            : [
                <span
                  className="flex size-10 items-center justify-center rounded-xl border bg-card shadow-xs ring-2 ring-card"
                  key={entry.slug}
                >
                  <SubscriptionMark className="size-6" provider={plan} />
                </span>,
              ];
        })}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-medium">
          {AI_BAND.title}
        </span>
        <span className="block text-xs leading-snug text-muted-foreground">
          {AI_BAND.line}
        </span>
      </span>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="secondary">
            {AI_BAND.button}
            <CaretDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          {apps.map((entry) => {
            const plan = planOfApp(entry);
            return (
              <DropdownMenuItem
                className="gap-2.5 py-2"
                key={entry.slug}
                onSelect={() => {
                  onOpenApp(entry.slug);
                }}
              >
                {iconOf(entry, "size-7 rounded-md p-0")}
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-snug font-medium">
                    {entry.name}
                  </span>
                  {plan === undefined ? null : (
                    <span className="block text-xs leading-snug text-muted-foreground">
                      {CONNECT_PLANS[plan]}
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </section>
  );
}

/**
 * The person's own apps on one line, each its icon over its name: as many as
 * the page shows at its width, with the count of them all as the way to the
 * rest.
 */
function OwnLine({
  onOpenAll,
  onOpenApp,
  own,
}: {
  onOpenAll: () => void;
  onOpenApp: (slug: string) => void;
  own: App[];
}) {
  const tiles = ownTiles(own);
  return (
    <PageSection
      more={
        tiles.length > OWN_SHOWN
          ? {
              // Every one already shows where the page is wide enough.
              ...(tiles.length > OWN_SHOWN_WIDE
                ? {}
                : { className: "@4xl/apps:hidden" }),
              label: `All ${tiles.length}`,
              onPress: onOpenAll,
            }
          : undefined
      }
      title={appsPartLabel("yours")}
    >
      <div className="flex gap-1">
        {tiles.slice(0, OWN_SHOWN_WIDE).map(({ app }, index) => (
          <OwnCell
            app={app}
            className={index < OWN_SHOWN ? "flex" : "hidden @4xl/apps:flex"}
            key={app.slug}
            onOpen={() => {
              onOpenApp(app.slug);
            }}
          />
        ))}
      </div>
    </PageSection>
  );
}

/**
 * One of the person's apps on their line: its icon over its name, dimmed
 * while it waits on something. Pressing it opens the app (`useAppPress`),
 * and a right click raises the app's own menu.
 */
function OwnCell({
  app,
  className,
  onOpen,
}: {
  app: App;
  className: string;
  onOpen: () => void;
}) {
  const press = useAppPress({
    name: app.name,
    onOpen,
    slug: app.slug,
    website: websiteOfApp(app, useConnectedPlans()),
  });
  const isConnected = app.status === "connected";
  return (
    <AppContextMenu
      app={app}
      name={app.name}
      onManage={press.manage}
      opens={press.destinations}
    >
      <button
        aria-label={isConnected ? app.name : `${app.name}, ${waitingLine(app)}`}
        className={cn(
          "w-16.5 shrink-0 flex-col items-center gap-1.5 rounded-xl py-1.5 hover:bg-foreground/5",
          className,
        )}
        {...press.clicks}
        onPointerDown={(event) => {
          pressShortcut(event, press.shortcut);
        }}
        type="button"
      >
        <AppIcon
          className={cn("size-10 rounded-xl p-0", !isConnected && "opacity-50")}
          icon={app.icon}
          name={app.name}
          site={app.site}
        />
        <span className="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">
          {app.name}
        </span>
      </button>
    </AppContextMenu>
  );
}

/** Cells holding the place of the person's own apps while they are on their way. */
function OwnLineSkeleton() {
  return (
    <div className="flex gap-1">
      {Array.from({ length: 3 }, (_, index) => (
        <span
          className="flex w-16.5 shrink-0 flex-col items-center gap-1.5 py-1.5"
          key={index}
        >
          <Skeleton className="size-10 rounded-xl" />
          <Skeleton className="h-3 w-10" />
        </span>
      ))}
    </div>
  );
}

/** The card a list of services ready to set up is drawn on, a hairline between its rows. */
function ReadyList({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border rounded-xl bg-card shadow-xs">
      {children}
    </div>
  );
}

/**
 * A service ready to set up: its icon, its name and a quiet line, a quiet
 * Set up, and a close that takes the row away for good. Its name opens the
 * service as a directory tile does (`useAppPress`); Set up sets the app up
 * from the directory and opens its page, where the sign-in starts.
 */
function ReadyRow({
  line,
  onClose,
  onOpen,
  onSetUp,
  service: { entry, icon },
}: {
  line: string;
  onClose: () => void;
  onOpen: () => void;
  onSetUp: () => void;
  service: ReadyService<CatalogEntry>;
}) {
  const press = useAppPress({
    name: entry.name,
    onOpen,
    slug: entry.slug,
    website: websiteOfService(entry, useConnectedPlans()),
  });
  return (
    <div className="flex h-12 items-center gap-2 pr-2.5 pl-4 first:rounded-t-xl last:rounded-b-xl hover:bg-muted/50">
      <button
        className="flex min-w-0 flex-1 items-center gap-3 self-stretch text-left"
        {...press.clicks}
        onContextMenu={press.onContextMenu}
        onPointerDown={(event) => {
          pressShortcut(event, press.shortcut);
        }}
        type="button"
      >
        <AppIcon
          className="size-6 rounded-md p-0"
          icon={icon ?? entry.icon}
          name={entry.name}
          site={`https://${entry.domain}`}
        />
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="shrink-0 text-sm font-medium">{entry.name}</span>
          <span className="truncate text-xs text-muted-foreground">{line}</span>
        </span>
      </button>
      <Button onClick={onSetUp} size="xs" variant="secondary">
        Set up
      </Button>
      <ToolbarTooltip label="Remove from list">
        <Button
          aria-label={`Remove ${entry.name} from list`}
          className="size-7 text-muted-foreground"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </ToolbarTooltip>
    </div>
  );
}

/**
 * A category of the directory as a card: the icons of its most used
 * services over its name. Pressing it opens the category as a page.
 */
function CategoryCard({
  entries,
  label,
  onOpen,
}: {
  entries: CatalogEntry[];
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      aria-label={label}
      className="flex min-h-21 min-w-0 flex-col justify-between gap-2.5 rounded-2xl bg-card px-3.5 py-3 text-left shadow-xs transition-shadow duration-200 hover:shadow-md"
      onClick={onOpen}
      type="button"
    >
      <span className="flex gap-1.5">
        {entries.slice(0, CARD_ICONS).map((entry) => (
          <AppIcon
            className="size-7 rounded-md p-0"
            icon={entry.icon}
            key={entry.slug}
            name={entry.name}
            site={`https://${entry.domain}`}
          />
        ))}
      </span>
      <span className="block truncate text-sm leading-snug font-medium">
        {label}
      </span>
    </button>
  );
}

/** The workspace's own apps matching every word typed, by name, slug, site or account. */
function searchOwn(own: App[], typed: string): App[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return own.filter((app) => {
    const haystack = [app.name, app.slug, app.site, app.account]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** One tile per service of the workspace's own, on its first account, with how many it has. */
function ownTiles(own: App[]) {
  const tiles: { app: App; count: number }[] = [];
  for (const app of own) {
    const tile = tiles.find(
      (each) => app.service !== undefined && each.app.service === app.service,
    );
    if (tile) {
      tile.count += 1;
    } else {
      tiles.push({ app, count: 1 });
    }
  }
  return tiles;
}

/**
 * One of the workspace's apps: its icon, its name and where it stands.
 * Pressing it opens the app (`useAppPress`), and a right click raises the
 * app's own menu.
 */
function OwnTile({
  app,
  count,
  onOpen,
}: {
  app: App;
  /** How many accounts of the service are here. */
  count: number;
  onOpen: () => void;
}) {
  const website = websiteOfApp(app, useConnectedPlans());
  const { destinations } = useOpenGestures(
    website === undefined
      ? { href: `/apps/${app.slug}`, kind: "screen" }
      : { kind: "page", url: website },
  );
  return (
    <AppContextMenu
      app={app}
      name={app.name}
      onManage={website === undefined ? undefined : onOpen}
      opens={destinations}
    >
      <Tile
        icon={app.icon}
        line={
          count > 1
            ? `${count} accounts`
            : app.status === "connected"
              ? signedInLine(app)
              : waitingLine(app)
        }
        name={app.name}
        onOpen={onOpen}
        site={app.site}
        target={app.slug}
        website={website}
      />
    </AppContextMenu>
  );
}

function signedInLine(app: Pick<App, "type"> & { authKind?: string }) {
  return app.type === "web" || app.authKind === "oauth"
    ? "Signed in"
    : "Connected";
}

/**
 * A service the directory knows: its icon, its name and tagline. It opens
 * the service as `Tile` does, its page being where it is connected; one
 * already here says where it stands instead.
 */
export function CatalogTile({
  entry,
  mine,
  onOpen,
}: {
  entry: CatalogEntry;
  /** The workspace's own apps that are this service, connected first, when it has any. */
  mine: (Pick<
    App,
    "hasCredential" | "home" | "service" | "slug" | "status" | "type"
  > & {
    authKind?: string;
  })[];
  onOpen: (slug: string) => void;
}) {
  const app = mine[0];
  const target = app?.slug ?? entry.slug;
  const plans = useConnectedPlans();
  return (
    <Tile
      icon={entry.icon}
      line={
        app === undefined
          ? entry.tagline
          : mine.length > 1
            ? `${mine.length} accounts`
            : app.status === "connected"
              ? signedInLine(app)
              : waitingLine(app)
      }
      name={entry.name}
      onOpen={() => {
        onOpen(target);
      }}
      site={`https://${entry.domain}`}
      target={target}
      website={
        app === undefined
          ? websiteOfService(entry, plans)
          : websiteOfApp(app, plans)
      }
    />
  );
}

/**
 * A search's answer for a service already here: a tile for each of its apps,
 * each saying which account it is, and one more that connects another, so
 * every account is a press away and adding one sits right beside them.
 */
function AccountTiles({
  apps,
  entry,
  onConnectAnother,
  onOpen,
}: {
  apps: App[];
  entry: CatalogEntry;
  onConnectAnother: () => void;
  onOpen: (slug: string) => void;
}) {
  const plans = useConnectedPlans();
  return (
    <>
      {apps.map((app) => (
        <Tile
          icon={app.icon ?? entry.icon}
          key={app.slug}
          line={
            app.status === "connected"
              ? (app.account ?? signedInLine(app))
              : waitingLine(app)
          }
          name={app.name}
          onOpen={() => {
            onOpen(app.slug);
          }}
          site={app.site ?? `https://${entry.domain}`}
          target={app.slug}
          website={websiteOfApp(app, plans)}
        />
      ))}
      <Tile
        icon={entry.icon}
        key={`${entry.slug}:another`}
        line="Add another account"
        name={entry.name}
        onOpen={onConnectAnother}
        site={`https://${entry.domain}`}
      />
    </>
  );
}

/**
 * What a press on an app does here: opens its website where it has one
 * (`website`), as a plain click opens a page from this tab, a Cmd-click or a
 * middle click in a tab of its own, with its page in Instrument (`onOpen`)
 * as Manage in its menu; opens its page otherwise. Dragged, it is a link to
 * the same place.
 */
function useAppPress({
  name,
  onOpen,
  slug,
  website,
}: {
  name: string;
  /** Opens the app's page in Instrument. */
  onOpen: () => void;
  slug: string;
  website: string | undefined;
}) {
  const href = `/apps/${slug}`;
  const opens = useOpenGestures(
    website === undefined
      ? { href, kind: "screen" }
      : { kind: "page", url: website },
  );
  const showOpenMenu = useShowOpenMenu();
  if (website === undefined) {
    return {
      clicks: opens.opening(onOpen),
      destinations: opens.destinations,
      manage: undefined,
      onContextMenu: opens.onContextMenu,
      shortcut: { href, title: name },
    };
  }
  return {
    clicks: opens.opening(() => {
      opens.primary?.run();
    }),
    destinations: opens.destinations,
    manage: onOpen,
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      // Info is the row that says what a thing is; for an app, its page.
      showOpenMenu(event, [
        ...opens.destinations,
        { id: "info", label: "Manage", run: onOpen, startsGroup: true },
      ]);
    },
    shortcut: { title: name, url: website },
  };
}

/**
 * The card every directory tile is: the service's icon, a name and a line
 * under it. Pressing it opens `target` (`useAppPress`), or does `onOpen`
 * where there is nothing to open. Dragged, it is a link to where a press
 * goes, as an app's row in the Apps menu is (`pressShortcut`).
 */
function Tile({
  icon,
  line,
  name,
  onContextMenu,
  onOpen,
  site,
  target,
  website,
  ...rest
}: {
  icon: string | undefined;
  line: string;
  name: string;
  onOpen: () => void;
  site: string | undefined;
  /** The app the tile opens, when it opens one. */
  target?: string;
  /** The app's website, which a press opens in place of its page. */
  website?: string | undefined;
} & Omit<ComponentProps<"button">, "name">) {
  const press = useAppPress({ name, onOpen, slug: target ?? "", website });
  return (
    // A card, the shadow's hairline as its edge, lifting under the pointer.
    <button
      className="flex h-18 w-full min-w-0 items-center gap-3 rounded-2xl bg-card px-4 text-left shadow-xs transition-shadow duration-200 hover:shadow-md"
      {...rest}
      {...(target === undefined ? { onClick: onOpen } : press.clicks)}
      onContextMenu={
        onContextMenu ??
        (target === undefined ? undefined : press.onContextMenu)
      }
      onPointerDown={(event) => {
        if (target !== undefined) {
          pressShortcut(event, press.shortcut);
        }
      }}
      type="button"
    >
      {/* No inset: the mark fills its box, and the tile is its surface. */}
      <AppIcon
        className="size-9 rounded-lg p-0"
        icon={icon}
        name={name}
        site={site}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] leading-snug font-medium">
          {name}
        </span>
        <span className="block truncate text-[13px] leading-snug text-muted-foreground">
          {line}
        </span>
      </span>
    </button>
  );
}

/** Tiles holding the directory's place, or the related services', while they are still on their way. */
function TileSkeletons({
  columns = 2,
  count = SKELETONS_SHOWN,
}: {
  columns?: 2 | 3;
  count?: number;
}) {
  return (
    <div className={columns === 3 ? THREE_COLUMNS : TWO_COLUMNS}>
      {Array.from({ length: count }, (_, index) => (
        <div
          className="flex h-18 items-center gap-3 rounded-2xl bg-card px-5 shadow-xs"
          key={index}
        >
          <Skeleton className="size-9 rounded-lg" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A service the directory does not list, as a tile that asks Instrument for it in a chat. */
function UnlistedTile({
  name,
  onConnect,
}: {
  name: string;
  onConnect: () => void;
}) {
  return (
    <button
      className="flex min-h-18 w-full items-center gap-3 rounded-2xl bg-card px-5 py-3 text-left shadow-xs transition-shadow duration-200 hover:shadow-md @xl/apps:col-span-2"
      onClick={onConnect}
      type="button"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <PlusIcon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] leading-snug font-medium">
          Connect {name}
        </span>
        <span className="block text-[13px] leading-snug text-muted-foreground">
          It isn’t listed here, but Instrument can try to set it up with you.
        </span>
      </span>
    </button>
  );
}

/** What an app not yet connected is waiting for, in a few words under its name. */
export function waitingLine(
  app: Pick<App, "status"> &
    FirstConnectNeeds & { connection?: { error?: string | undefined } },
): string {
  switch (app.status) {
    case "declined": {
      return "Not connected";
    }
    case "failed": {
      // The service's own words are three lines of SDK talk and belong on
      // the app's page, where there is room to read them and something to
      // press. A mark says which app is the problem; that is the whole of
      // its job.
      return "Couldn’t connect";
    }
    case "needs-approval": {
      return "Needs your go-ahead";
    }
    case "needs-key": {
      return "Needs a key";
    }
    case "needs-sign-in": {
      return app.connection?.error ? "Sign in again" : "Needs a sign-in";
    }
    case "stale": {
      return "Changed since tested";
    }
    default: {
      switch (firstConnectNeed(app)) {
        case "go-ahead": {
          return "Needs your go-ahead";
        }
        case "key": {
          return "Needs a key";
        }
        case "sign-in": {
          return "Needs a sign-in";
        }
        case "test": {
          return "Not connected";
        }
      }
    }
  }
}

type FirstConnectNeeds = {
  authKind?: string;
  hasCredential: boolean;
  type: App["type"];
};

/**
 * What an app never connected on this computer takes from the person first:
 * one set up on another computer of the workspace, or by a chat that ended
 * before it tested it. Its sign-in and keys stay on the computer they were
 * given on, so here it asks for them again; only an app with nothing to give
 * (or a credential already here) is just tested.
 */
export function firstConnectNeed(
  app: FirstConnectNeeds,
): "go-ahead" | "key" | "sign-in" | "test" {
  if (app.type === "web") {
    return "sign-in";
  }
  if (app.type === "mcp-local") {
    return "go-ahead";
  }
  if (app.hasCredential || app.authKind === "none") {
    return "test";
  }
  return app.authKind === "oauth" ? "sign-in" : "key";
}

/** Whether the words are some app's own name, slug, or alias. */
function namesOne(
  matches: { aliases?: string[] | undefined; name: string; slug: string }[],
  typed: string,
): boolean {
  const words = typed.trim().toLowerCase();
  return matches.some(
    (entry) =>
      entry.name.toLowerCase() === words ||
      entry.slug === words ||
      (entry.aliases ?? []).some((alias) => alias.toLowerCase() === words),
  );
}
