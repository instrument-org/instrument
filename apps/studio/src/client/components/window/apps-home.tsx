import { displayLocale } from "@/client/lib/display-locale";
import { useDecisionModelAvailable } from "@/client/hooks/use-decision";
import { FieldKeys } from "@/client/components/field-keys";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Skeleton } from "@/client/components/ui/skeleton";
import { AppIcon, SignInBadge } from "@/client/components/window/app-icon";
import {
  appCategoryGroups,
  appsPartLabel,
  type AppsPart,
} from "@/client/components/window/apps-parts";
import {
  AllLink,
  AppRow,
  CategoryCard,
  IconPile,
  RowColumns,
  rowColumnsFor,
  type RowColumnCount,
  RowPill,
  RowSkeletons,
  SHELF_SHOWN,
  ShelfGroup,
  ShelfHead,
  useFromLayoutWidth,
} from "@/client/components/window/apps-rows";
import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  pickedToSetUp,
  type ReadyFrom,
  type ReadyService,
  readyShownFirst,
  readyToSetUp,
} from "@/client/components/window/ready-to-set-up";
import { useConnectOnPage } from "@/client/components/window/use-connect-from-directory";
import { AppContextMenu } from "@/client/components/window/app-menu";
import { pressShortcut } from "@/client/components/window/drag/press-bookmark";
import { PageSection } from "@/client/components/window/page-section";
import {
  isUncheckedWebApp,
  isUsableApp,
  isUsableOnSite,
  websiteOfApp,
} from "@/client/components/window/app-website";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { noteAppHomePage } from "@/client/hooks/use-browser-history";
import { useFindTarget } from "@/client/hooks/use-find-target";
import {
  useOpenGestures,
  useShowOpenMenu,
} from "@/client/hooks/use-open-target";
import { hasNoPlan, planOfApp } from "@/client/lib/ai-apps";
import { keptAtom } from "@/client/lib/kept-state";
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
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

type App = RPCOutput["apps"]["list"]["apps"][number];
type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];
/** A row of the page, drawn once its place in its column is known. */
type Row = (isLast: boolean) => ReactNode;

/**
 * A search this long that names no service by its words is asked of the
 * decision model for the services it means.
 */
export const MEANING_MIN_LENGTH = 3;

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

/** How many places the person's own apps take before the page is measured. */
const OWN_SHOWN = 5;
/** How many lines the person's own apps take at most. */
const OWN_LINES = 2;
/** The width one of the person's apps takes on their line, its gap included, in layout pixels. */
const OWN_CELL_WIDTH = 70;
/** How far the line reaches left of the page's edge, so the first icon lines up with the heading. */
const OWN_LINE_OUTSET = 12;
/** How many apps the first page's names of a category's card give. */
const CARD_NAMES = 3;
/** How many places the related services' rows hold while the model is asked. */
const RELATED_SKELETONS = 3;

/** Where services ready to set up were found, in the order their lists come. */
const READY_FROM: ReadyFrom[] = ["setup", "computer", "browser"];

/** Whether the Ready to set up card is open on the first page. */
const readyOpenAtom = keptAtom("view", "apps-ready-open.v1", true);
/**
 * How many services Ready to set up listed when it last showed, so the card
 * holds that room while this launch looks again.
 */
const readyCountAtom = keptAtom("view", "apps-ready-count.v1", 0);

/**
 * A service's line in Ready to set up on the first page: where it was found,
 * or for one picked in setup, what it is.
 */
function readyRowLine(service: ReadyService<CatalogEntry>): string {
  switch (service.from) {
    case "browser": {
      return "In this browser";
    }
    case "computer": {
      return `On this ${osConventions().computerKind}`;
    }
    case "setup": {
      return service.entry.tagline;
    }
  }
}

/**
 * Where the services ready to set up were found, as their list's heading
 * says it. The ones picked in setup come first under no heading.
 */
function readyFromHeading(from: ReadyFrom): string | undefined {
  switch (from) {
    case "browser": {
      return `From your ${APP_NAME} browser`;
    }
    case "computer": {
      return `On your ${osConventions().computerKind}`;
    }
    case "setup": {
      return undefined;
    }
  }
}

/** The line under Ready to set up, naming where its apps came from. */
function readyLine(ready: ReadyService<unknown>[]): string {
  const has = (from: ReadyFrom) =>
    ready.some((service) => service.from === from);
  const found = [
    has("setup") && "apps you picked in setup",
    has("computer") && `apps on your ${osConventions().computerKind}`,
    has("browser") && `sites you visit in ${APP_NAME}`,
  ].filter((part) => part !== false);
  const named =
    found.length > 1
      ? `${found.slice(0, -1).join(", ")} and ${found.at(-1) ?? ""}`
      : found.join("");
  return `${named.charAt(0).toUpperCase()}${named.slice(1)}. Set them up to use them in your chats.`;
}

/**
 * The Apps place's new tab. Its first page is the apps this workspace
 * reaches on one line, the services found here that are ready to set up on
 * a card, a shelf of each category's most used apps under its group, and
 * the categories as cards at its foot, under a band about AI plans while
 * none is connected. A category, everything ready to set up and the
 * person's own apps are each a page of their own (`part`), drawn as the
 * shelves' rows. A search on any of them is of every app and takes the
 * page's place.
 *
 * A row opens the app's page, which is where it is set up and managed: Set
 * up opens it too, and the page connects (`connectsDueAtom`). An
 * app the person has carries Open at its row's end, which opens the app as
 * its icon on their line does (`useAppPress`).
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

  // The field answers every key at once; the rows follow a beat behind
  // when a keystroke's render would hold the next one up.
  const typed = useDeferredValue(query.trim());
  const matches = typed === "" ? more : searchDirectory(listed, typed);
  // The workspace's own apps the words name, less those a service's rows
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
  const connectOnPage = useConnectOnPage();
  // Connect opens the app's page where a press on its row would, and the
  // page connects.
  const connect = (entry: CatalogEntry, asked?: { another?: boolean }) => {
    connectOnPage(entry, asked);
    onOpenApp(entry.slug);
  };
  const { close, ready } = useReadyToSetUp({
    apps: listData?.apps,
    isRead: listData !== undefined && catalogData !== undefined,
    listed,
    mineOf,
    toSetUp: listData?.toSetUp,
  });
  const [readyCount, setReadyCount] = useAtom(readyCountAtom);
  useEffect(() => {
    if (ready !== undefined && ready.length !== readyCount) {
      setReadyCount(ready.length);
    }
  }, [ready, readyCount, setReadyCount]);
  // The AIs whose plan chats here can run on, for the band shown while none
  // is connected.
  const plans = useConnectedPlans();
  const planApps = more
    .filter((entry) => planOfApp(entry) !== undefined)
    .toSorted((a, b) => aiOrder(a.slug) - aiOrder(b.slug));

  // The page's column, three rows across where it is wide, two where it is
  // narrower, and one beside a chat.
  const columnRef = useRef<HTMLDivElement>(null);
  const columns = useFromLayoutWidth(columnRef, rowColumnsFor);
  // Three down each column.
  const shelfShown = columns * 3;

  const entryIcon = (entry: CatalogEntry, icon?: string) => (
    <AppIcon
      className="size-10"
      icon={icon ?? entry.icon}
      name={entry.name}
      plate
      site={`https://${entry.domain}`}
    />
  );
  // A service of the directory; one the person has keeps its place, with
  // Open at its end.
  const entryRow =
    (entry: CatalogEntry): Row =>
    (isLast) => {
      const app = mineOf(entry)[0];
      const target = app?.slug ?? entry.slug;
      return (
        <AppRow
          end={
            app === undefined ? undefined : (
              <OpenPill app={app} onOpenApp={onOpenApp} />
            )
          }
          href={`/apps/${target}`}
          icon={entryIcon(entry)}
          isLast={isLast}
          key={entry.slug}
          line={entry.tagline}
          name={entry.name}
          onPress={() => {
            onOpenApp(target);
          }}
        />
      );
    };
  // One of the person's apps, saying where it stands: by its account where
  // `account` asks for it, as a search lays a service's accounts out.
  const ownRow =
    (
      app: App,
      shown: { account?: boolean; count?: number },
      entry?: CatalogEntry,
    ): Row =>
    (isLast) => {
      const isConnected = app.status === "connected";
      const isUnchecked = isUncheckedWebApp(app);
      const isOnSite = isUsableOnSite(app);
      const count = shown.count ?? 1;
      return (
        <AppRow
          end={
            isConnected || isUnchecked || isOnSite ? (
              <OpenPill app={app} onOpenApp={onOpenApp} />
            ) : undefined
          }
          href={`/apps/${app.slug}`}
          icon={
            <span className="relative inline-flex">
              <AppIcon
                className="size-10"
                icon={app.icon ?? entry?.icon}
                name={app.name}
                plate
                site={
                  app.site ??
                  (entry === undefined ? undefined : `https://${entry.domain}`)
                }
              />
              {isOnSite && <SignInBadge />}
            </span>
          }
          isLast={isLast}
          key={app.slug}
          line={
            count > 1
              ? `${count} accounts`
              : isConnected
                ? ((shown.account === true ? app.account : undefined) ??
                  signedInLine(app))
                : isUnchecked
                  ? "Added"
                  : isOnSite
                    ? "Using the website"
                    : waitingLine(app)
          }
          name={app.name}
          onPress={() => {
            onOpenApp(app.slug);
          }}
        />
      );
    };
  // A search lays a service already here out account by account, with a
  // row that connects another beside them.
  const searchRows = (entry: CatalogEntry): Row[] => {
    const mine = mineOf(entry);
    return mine.length === 0
      ? [entryRow(entry)]
      : [
          ...mine.map((app) => ownRow(app, { account: true }, entry)),
          (isLast) => (
            <AppRow
              icon={entryIcon(entry)}
              isLast={isLast}
              key={`${entry.slug}:another`}
              line="Add another account"
              name={entry.name}
              onPress={() => {
                connect(entry, { another: true });
              }}
            />
          ),
        ];
  };
  const unlistedRow: Row = (isLast) => (
    <AppRow
      icon={
        <span className="grid size-10 place-items-center rounded-[28%] bg-muted text-muted-foreground">
          <PlusIcon className="size-4" />
        </span>
      }
      isLast={isLast}
      key="unlisted"
      line="It isn’t listed here, but Instrument can try to set it up with you."
      name={`Connect “${typed}”`}
      onPress={connectTyped}
    />
  );
  const readyRow =
    (service: ReadyService<CatalogEntry>, line: string): Row =>
    (isLast) => (
      <AppRow
        end={
          <RowPill
            onClick={() => {
              connect(service.entry);
            }}
          >
            Set up
          </RowPill>
        }
        href={`/apps/${service.entry.slug}`}
        icon={entryIcon(service.entry, service.icon)}
        isLast={isLast}
        key={service.entry.slug}
        line={line}
        name={service.entry.name}
        onClose={() => {
          close(service.entry.slug);
        }}
        onPress={() => {
          onOpenApp(service.entry.slug);
        }}
      />
    );
  const shelfGroups = appCategoryGroups(categories);

  // The first page, unsearched, built apart from the search's results.
  const firstPage = (
    <>
      {/* Holds its room while the directory is on its way. */}
      {hasNoPlan(plans) &&
      (catalogData === undefined || planApps.length > 0) ? (
        <AiBand apps={planApps} onOpenApp={onOpenApp} />
      ) : null}
      {listData === undefined ? (
        <section>
          <ShelfHead>{appsPartLabel("yours")}</ShelfHead>
          <OwnLineSkeleton />
        </section>
      ) : own.length > 0 ? (
        <OwnLine
          onOpenAll={() => {
            onOpenPart("yours");
          }}
          onOpenApp={onOpenApp}
          own={own}
        />
      ) : null}
      {(ready?.length ?? readyCount) > 0 ? (
        <ReadyCard
          columns={columns}
          expected={readyCount}
          onOpenAll={() => {
            onOpenPart("ready");
          }}
          ready={ready}
          rowFor={(service) => readyRow(service, readyRowLine(service))}
        />
      ) : null}
      {catalogData === undefined
        ? // Each shelf of the first group holds its place under its own
          // name, so nothing moves when the apps arrive.
          appCategoryGroups()
            .slice(0, 1)
            .map((group) => (
              <ShelfGroup key={group.label} title={group.label}>
                {group.categories.map((id) => (
                  <section key={id}>
                    <ShelfHead>{appsPartLabel(id)}</ShelfHead>
                    <div className="mt-2.5">
                      <RowSkeletons columns={columns} count={shelfShown} />
                    </div>
                  </section>
                ))}
              </ShelfGroup>
            ))
        : shelfGroups.map((group) => (
            <ShelfGroup key={group.label} title={group.label}>
              {group.categories.map((id) => {
                const entries = inCategory(id);
                const shown = entries.slice(0, shelfShown);
                return (
                  <section key={id}>
                    <ShelfHead
                      all={
                        entries.length > shown.length
                          ? {
                              count: entries.length,
                              onPress: () => {
                                onOpenPart(id);
                              },
                            }
                          : undefined
                      }
                    >
                      {appsPartLabel(id)}
                    </ShelfHead>
                    <div className="mt-2.5">
                      <RowColumns
                        columns={columns}
                        rows={shown.map(entryRow)}
                      />
                    </div>
                  </section>
                );
              })}
            </ShelfGroup>
          ))}
      {catalogData === undefined ? null : (
        <section className="pt-2">
          <h2 className="font-serif text-2xl leading-tight font-normal tracking-tight">
            All categories
          </h2>
          <div
            className={cn(
              "mt-5 grid gap-3",
              columns === 3
                ? "grid-cols-3"
                : columns === 2
                  ? "grid-cols-2"
                  : "grid-cols-1",
            )}
          >
            {shelfGroups
              .flatMap((group) => group.categories)
              .map((id) => (
                <CategoryCard
                  category={id}
                  key={id}
                  label={appsPartLabel(id)}
                  names={inCategory(id)
                    .slice(0, CARD_NAMES)
                    .map((entry) => entry.name)}
                  onOpen={() => {
                    onOpenPart(id);
                  }}
                />
              ))}
          </div>
        </section>
      )}
    </>
  );

  // A part of the page, as a page of its own.
  const partPage =
    part === undefined ? null : part === "ready" && ready === undefined ? (
      <RowSkeletons columns={columns} count={Math.max(readyCount, 1)} />
    ) : part === "ready" ? (
      <div className="space-y-8 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-7">
        {READY_FROM.map((where) => {
          const found = (ready ?? []).filter(
            (service) => service.from === where,
          );
          const heading = readyFromHeading(where);
          return found.length === 0 ? null : (
            <section key={where}>
              {heading === undefined ? null : <ShelfHead>{heading}</ShelfHead>}
              <div className={heading === undefined ? undefined : "mt-2.5"}>
                <RowColumns
                  across
                  columns={columns}
                  rows={found.map((service) =>
                    readyRow(service, service.entry.tagline),
                  )}
                />
              </div>
            </section>
          );
        })}
      </div>
    ) : part === "yours" ? (
      <RowColumns
        columns={columns}
        rows={ownTiles(own).map(({ app, count }) => ownRow(app, { count }))}
      />
    ) : catalogData === undefined ? (
      <RowSkeletons columns={columns} count={SHELF_SHOWN} />
    ) : (
      <RowColumns columns={columns} rows={inCategory(part).map(entryRow)} />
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
      <div
        className="mx-auto w-full max-w-5xl px-10 pt-12 pb-20"
        ref={columnRef}
      >
        <header className="max-w-xl">
          <h1 className="font-serif text-3xl leading-tight font-normal tracking-tight">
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
                more.length > 0
                  ? `Search ${more.length.toLocaleString(displayLocale)} apps`
                  : "Search apps"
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

        <div className="mt-4 space-y-8">
          {typed === "" ? (
            (partPage ?? firstPage)
          ) : catalogData === undefined ? (
            <RowSkeletons columns={columns} count={SHELF_SHOWN} />
          ) : (
            <div className="space-y-6">
              {isFound ? (
                <RowColumns
                  across
                  columns={columns}
                  rows={[
                    ...matchedOwn.map((app) => ownRow(app, {})),
                    ...matches.flatMap(searchRows),
                  ]}
                />
              ) : null}
              {asksMeaning && !(answered && meant.length === 0) ? (
                answered ? (
                  <div className="animate-in duration-200 fade-in-0">
                    <RowColumns
                      across
                      columns={columns}
                      rows={meant.flatMap(searchRows)}
                    />
                  </div>
                ) : (
                  <RowSkeletons columns={columns} count={RELATED_SKELETONS} />
                )
              ) : // A service the words name exactly, listed or already
              // yours, is the one meant, so the way to ask for one that isn't
              // listed would only offer it a second time.
              namesOne(matches, typed) || namesOne(own, typed) ? null : (
                <RowColumns columns={1} rows={[unlistedRow]} />
              )}
              {meant.length > 0 ? (
                <RowColumns columns={1} rows={[unlistedRow]} />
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
 * the page's rows across its renders. Worked out in the page, among the
 * hooks that follow, the compiler keeps none of it.
 */
export function useDirectory() {
  // The data alone: a query's own result is a new object on every render.
  const list = useQuery(
    rpcClient.apps.live.list.experimental_liveOptions(),
  ).data;
  const catalog = useQuery(
    rpcClient.apps.live.catalog.experimental_liveOptions(),
  ).data;
  // One that never connected is the service's page's alone, so its rows
  // keep offering the service.
  const apps = (list?.apps ?? NO_APPS).filter(
    (app) => app.neverConnected !== true,
  );
  // Connected and added first, since theirs are the fronts worth opening;
  // the ones still being set up follow, each saying what it waits for.
  const isUsable = (app: App) =>
    app.status === "connected" || isUncheckedWebApp(app) || isUsableOnSite(app);
  const own = [
    ...apps.filter((app) => isUsable(app)),
    ...apps.filter((app) => !isUsable(app)),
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
 * set up, most recently used first; undefined until the browser has answered.
 */
function useFromBrowser(
  listed: CatalogEntry[],
  mineOf: (entry: CatalogEntry) => App[],
): CatalogEntry[] | undefined {
  const used = useQuery(rpcClient.apps.fromBrowser.queryOptions());
  if (used.isError) {
    return [];
  }
  return used.data?.flatMap(({ slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0 ? [] : [entry];
  });
}

/**
 * The directory's services whose app for macOS is installed here and that
 * are not set up, most used first, each with that app's icon where it has
 * one; undefined until Launch Services has answered, empty off macOS.
 */
export function useOnThisMac(
  listed: CatalogEntry[],
  mineOf: (entry: CatalogEntry) => App[],
): { entry: CatalogEntry; icon: string | undefined }[] | undefined {
  const installed = useQuery(
    rpcClient.apps.onThisMac.queryOptions({
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  if (installed.isError) {
    return [];
  }
  return installed.data?.flatMap(({ icon, slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0
      ? []
      : [{ entry, icon }];
  });
}

/**
 * The services ready to set up (`readyToSetUp`): picked in setup, installed
 * on this computer or used in this browser, less the ones whose row the
 * person closed here. Closing one found here takes it off at once and tells
 * main, which keeps it away for good on this computer; closing one picked
 * in setup only takes it off the To set up list.
 */
function useReadyToSetUp({
  apps,
  isRead,
  listed,
  mineOf,
  toSetUp,
}: {
  apps: App[] | undefined;
  /** The workspace's apps and the directory are both read. */
  isRead: boolean;
  listed: CatalogEntry[];
  mineOf: (entry: CatalogEntry) => App[];
  /** The To set up list, the services picked in setup. */
  toSetUp: string[] | undefined;
}) {
  // Both are asked as the page opens, and the slower one (Launch Services
  // and each app's icon) sets when the list shows.
  const fromBrowser = useFromBrowser(listed, mineOf);
  const onThisComputer = useOnThisMac(listed, mineOf);
  const queryClient = useQueryClient();
  const closedOptions = rpcClient.apps.readyToSetUpClosed.queryOptions();
  const closed = useQuery(closedOptions).data;
  const closeRow = useMutation(
    rpcClient.apps.closeReadyToSetUp.mutationOptions(),
  );
  const dropPick = useMutation(rpcClient.apps.dropToSetUp.mutationOptions());
  // An AI whose plan is connected is the person's already, as the side
  // panel lists it (`useOwnApps`), so it is not offered here.
  const plans = useConnectedPlans();
  const isOwnPlan = ({ entry }: ReadyService<CatalogEntry>) => {
    const plan = planOfApp(entry);
    return plan !== undefined && plans?.[plan] === true;
  };
  const picked = pickedToSetUp({
    apps: apps ?? [],
    listed,
    toSetUp: toSetUp ?? [],
  });
  return {
    close: (service: string) => {
      if (picked.some((entry) => entry.slug === service)) {
        dropPick.mutate({ service });
        return;
      }
      queryClient.setQueryData(closedOptions.queryKey, (was) => [
        ...(was ?? []),
        service,
      ]);
      closeRow.mutate({ service });
    },
    // Undefined until every place has answered, so the list shows once,
    // whole, in its final order: no service already here or closed shows
    // on its way out, and no row arrives after the rest.
    ready:
      !isRead ||
      closed === undefined ||
      fromBrowser === undefined ||
      onThisComputer === undefined
        ? undefined
        : readyToSetUp({ closed, fromBrowser, onThisComputer, picked }).filter(
            (service) => !isOwnPlan(service),
          ),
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
        {apps.length === 0
          ? Array.from({ length: 3 }, (_, index) => (
              <Skeleton
                className="size-10 rounded-xl ring-2 ring-card"
                key={index}
              />
            ))
          : null}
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
          <Button disabled={apps.length === 0} size="sm" variant="secondary">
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
 * The person's own apps on up to two lines, each its icon over its name.
 * When they don't all fit, the last place is a pile of the rest's icons
 * that opens them all, as the count of them all in the heading does.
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
  // The line's own width, which leaves out the column's side padding.
  const lineRef = useRef<HTMLElement>(null);
  const places = useFromLayoutWidth(lineRef, (width) =>
    width > 0
      ? OWN_LINES *
        Math.max(1, Math.floor((width + OWN_LINE_OUTSET) / OWN_CELL_WIDTH))
      : OWN_SHOWN,
  );
  const tiles = ownTiles(own);
  const shown = tiles.length > places ? tiles.slice(0, places - 1) : tiles;
  const rest = tiles.slice(shown.length);
  return (
    <section ref={lineRef}>
      <ShelfHead
        all={
          rest.length > 0
            ? { count: tiles.length, onPress: onOpenAll }
            : undefined
        }
      >
        {appsPartLabel("yours")}
      </ShelfHead>
      <div className="mt-3 -ml-3 flex flex-wrap gap-1">
        {shown.map(({ app }) => (
          <OwnCell
            app={app}
            key={app.slug}
            onOpen={() => {
              onOpenApp(app.slug);
            }}
          />
        ))}
        {rest.length > 0 ? (
          <button
            aria-label={`${rest.length} more`}
            className="flex w-16.5 shrink-0 flex-col items-center gap-1.5 rounded-xl py-1.5 hover:bg-foreground/5"
            onClick={onOpenAll}
            type="button"
          >
            <IconPile>
              {rest.slice(0, 4).map(({ app }) => (
                <AppIcon
                  className="rounded-[23%] p-0"
                  icon={app.icon}
                  key={app.slug}
                  name={app.name}
                  site={app.site}
                  size="sm"
                />
              ))}
            </IconPile>
            <span className="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">
              {`${rest.length} more`}
            </span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

/**
 * One of the person's apps on their line: its icon over its name, or, while
 * it waits on something, its icon dimmed over what it waits for, with the
 * name left to the icon and the button's label. Pressing it opens the app
 * (`useAppPress`), its page while it waits, and a right click raises the
 * app's own menu.
 */
function OwnCell({ app, onOpen }: { app: App; onOpen: () => void }) {
  const press = useAppPress({
    name: app.name,
    onOpen,
    slug: app.slug,
    website: websiteOfApp(app),
  });
  const isUsable = isUsableApp(app) || isUsableOnSite(app);
  return (
    <AppContextMenu
      app={app}
      name={app.name}
      onManage={press.manage}
      opens={press.destinations}
    >
      <button
        aria-label={isUsable ? app.name : `${app.name}, ${waitingLine(app)}`}
        className="flex w-16.5 shrink-0 flex-col items-center gap-1.5 rounded-xl py-1.5 hover:bg-foreground/5"
        {...press.clicks}
        onPointerDown={(event) => {
          pressShortcut(event, press.shortcut);
        }}
        type="button"
      >
        <span className="relative inline-flex">
          <AppIcon
            className={cn("size-10", !isUsable && "opacity-50")}
            icon={app.icon}
            name={app.name}
            plate
            site={app.site}
          />
          {isUsableOnSite(app) && <SignInBadge />}
        </span>
        {isUsable ? (
          <span className="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">
            {app.name}
          </span>
        ) : (
          <span className="line-clamp-2 max-w-full px-0.5 text-center text-[11px] leading-tight text-muted-foreground">
            {waitingLine(app)}
          </span>
        )}
      </button>
    </AppContextMenu>
  );
}

/** Cells holding the place of the person's own apps while they are on their way. */
function OwnLineSkeleton() {
  return (
    <div className="mt-3 -ml-3 flex gap-1">
      {Array.from({ length: 3 }, (_, index) => (
        <span
          className="flex w-16.5 shrink-0 flex-col items-center gap-1.5 py-1.5"
          key={index}
        >
          <Skeleton className="size-10 rounded-[28%]" />
          <Skeleton className="h-3 w-10" />
        </span>
      ))}
    </div>
  );
}

/**
 * Open at the end of an app's row: opens the app as its icon on the
 * person's line does (`useAppPress`), its website where it has one.
 */
function OpenPill({
  app,
  onOpenApp,
}: {
  app: App;
  onOpenApp: (slug: string) => void;
}) {
  const press = useAppPress({
    name: app.name,
    onOpen: () => {
      onOpenApp(app.slug);
    },
    slug: app.slug,
    website: websiteOfApp(app),
  });
  return (
    <RowPill aria-label={`Open ${app.name}`} {...press.clicks}>
      Open
    </RowPill>
  );
}

/**
 * The services found here and not set up, on a card of their own under its
 * heading, which folds it away for good on this computer: the first five
 * across three columns and the rest as one more cell, a pile of their icons
 * that opens the whole list. Two lines of two where the page is narrower, and
 * beside a chat, one column of three.
 */
function ReadyCard({
  columns,
  expected,
  onOpenAll,
  ready,
  rowFor,
}: {
  columns: RowColumnCount;
  /** How many the card listed last time, the room it holds while `ready` is undefined. */
  expected: number;
  onOpenAll: () => void;
  ready: ReadyService<CatalogEntry>[] | undefined;
  rowFor: (service: ReadyService<CatalogEntry>) => Row;
}) {
  const [isOpen, setIsOpen] = useAtom(readyOpenAtom);
  const places = columns === 1 ? 3 : columns * 2;
  if (ready === undefined) {
    return (
      <ReadyCardFrame isOpen={isOpen} onToggle={setIsOpen}>
        <div className="mt-0.5 flex h-5 items-center">
          <Skeleton className="h-2.5 w-64 max-w-full" />
        </div>
        <div className="mt-2">
          <RowSkeletons columns={columns} count={Math.min(expected, places)} />
        </div>
      </ReadyCardFrame>
    );
  }
  const shown = readyShownFirst(
    ready,
    ready.length > places ? places - 1 : places,
  );
  const rest = ready.filter((service) => !shown.includes(service));
  const restRow: Row = (isLast) => (
    <AppRow
      end={<CaretRightIcon className="size-3.5 text-muted-foreground" />}
      icon={
        <IconPile>
          {rest.slice(0, 4).map(({ entry, icon }) => (
            <AppIcon
              className="rounded-[23%] p-0"
              icon={icon ?? entry.icon}
              key={entry.slug}
              name={entry.name}
              site={`https://${entry.domain}`}
              size="sm"
            />
          ))}
        </IconPile>
      }
      isLast={isLast}
      key="rest"
      line={`${rest
        .slice(0, 2)
        .map(({ entry }) => entry.name)
        .join(", ")} and more`}
      name={`${rest.length} more`}
      onPress={onOpenAll}
    />
  );
  return (
    <ReadyCardFrame
      all={
        ready.length > shown.length ? (
          <AllLink count={ready.length} onPress={onOpenAll} />
        ) : null
      }
      isOpen={isOpen}
      onToggle={setIsOpen}
    >
      {/* Fades in over the room the card held while it looked. */}
      <div className="animate-in duration-200 fade-in-0">
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
          {readyLine(ready)}
        </p>
        <div className="mt-2">
          <RowColumns
            across
            columns={columns}
            rows={[...shown.map(rowFor), ...(rest.length > 0 ? [restRow] : [])]}
          />
        </div>
      </div>
    </ReadyCardFrame>
  );
}

/** The Ready to set up card around its list: its ground and the heading that folds it. */
function ReadyCardFrame({
  all,
  children,
  isOpen,
  onToggle,
}: {
  all?: ReactNode;
  children: ReactNode;
  isOpen: boolean;
  onToggle: (isOpen: boolean) => void;
}) {
  return (
    <section
      className="-mx-5 rounded-2xl border border-transparent px-5 pt-4.5 pb-1.5"
      style={READY_CARD_GROUND}
    >
      <div className="flex items-center justify-between gap-3">
        <h2>
          <button
            aria-expanded={isOpen}
            className="inline-flex items-center gap-1.5 text-[15px] leading-5 font-medium text-foreground/75 hover:text-foreground"
            onClick={() => {
              onToggle(!isOpen);
            }}
            type="button"
          >
            {appsPartLabel("ready")}
            <CaretDownIcon
              className={cn(
                "size-3 text-muted-foreground transition-transform",
                !isOpen && "-rotate-90",
              )}
            />
          </button>
        </h2>
        {all}
      </div>
      {isOpen ? children : <div className="h-3" />}
    </section>
  );
}

/**
 * The Ready to set up card's ground: a faint wash of blue and green from its
 * top left over the page's own surface, and an edge that takes the same
 * colors at that corner and fades to the page's hairline.
 */
const READY_CARD_GROUND = {
  background: [
    "radial-gradient(58% 120% at 0% 0%, light-dark(color-mix(in srgb, #C5D8E8 22%, transparent), color-mix(in srgb, #173963 20%, transparent)) 0%, transparent 72%) padding-box",
    "radial-gradient(76% 158% at 38% -35%, light-dark(color-mix(in srgb, #C8FAE5 17%, transparent), color-mix(in srgb, #117859 13%, transparent)) 0%, transparent 72%) padding-box",
    "linear-gradient(var(--color-background), var(--color-background)) padding-box",
    "linear-gradient(170deg, light-dark(color-mix(in srgb, #6F9AC0 26%, var(--color-border)), color-mix(in srgb, #1FC58E 34%, var(--color-border))) 0%, light-dark(color-mix(in srgb, #5EE3B5 26%, var(--color-border)), color-mix(in srgb, #3D74AE 55%, var(--color-border))) 14%, var(--color-border) 38%) border-box",
  ].join(", "),
  boxShadow: "0 1px 2px rgb(0 0 0 / 0.03), 0 3px 10px -6px rgb(0 0 0 / 0.06)",
};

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

/** One per service of the workspace's own, on its first account, with how many it has. */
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

function signedInLine(app: Pick<App, "type"> & { authKind?: string }) {
  return app.type === "web" || app.authKind === "oauth"
    ? "Signed in"
    : "Connected";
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
  // Opening the site from here is no sign the person uses the service, so
  // history keeps it out of the Apps page's suggestions.
  const clicks = opens.opening(() => {
    opens.primary?.run();
  });
  const destinations = opens.destinations.map((destination) => ({
    ...destination,
    run: () => {
      noteAppHomePage(website);
      destination.run();
    },
  }));
  return {
    clicks: {
      ...clicks,
      onAuxClick: (event: Parameters<typeof clicks.onAuxClick>[0]) => {
        noteAppHomePage(website);
        clicks.onAuxClick(event);
      },
      onClick: (event: Parameters<typeof clicks.onClick>[0]) => {
        noteAppHomePage(website);
        clicks.onClick(event);
      },
    },
    destinations,
    manage: onOpen,
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      // Info is the row that says what a thing is; for an app, its page.
      showOpenMenu(event, [
        ...destinations,
        { id: "info", label: "Manage", run: onOpen, startsGroup: true },
      ]);
    },
    shortcut: { title: name, url: website },
  };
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
      return "Needs permission";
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
          return "Needs permission";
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
