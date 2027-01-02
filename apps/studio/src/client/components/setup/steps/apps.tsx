import { type CatalogEntry } from "@/client/components/window/app-website";
import { displayLocale } from "@/client/lib/display-locale";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  MEANING_MIN_LENGTH,
  useDirectory,
} from "@/client/components/window/apps-home";
import { useOnThisMac } from "@/client/components/window/use-ready-to-set-up";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { useDecisionModelAvailable } from "@/client/hooks/use-decision";
import { noResultsFor } from "@/client/lib/no-results";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  APP_CATEGORIES,
  type AppCategory,
  searchDirectory,
} from "@instrument-org/shared/app-directory";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

/**
 * The apps the step offers when nothing is searched, by directory slug, in
 * order: well-known ones first, each drawn by a mark that reads at tile size,
 * then a row of ones less obvious that plenty of people use. An app found on
 * this computer shows there instead, and the rest move up.
 */
const POPULAR_APPS = [
  "slack",
  "notion",
  "gmail",
  "google-calendar",
  "figma",
  "linear",
  "asana",
  "trello",
  "todoist",
  "zoom",
  "github",
  "spotify",
  "strava",
  "goodreads",
  "duolingo",
  "opentable",
];
/**
 * What comes after Popular as the list scrolls, in order, before the rest of
 * the directory by how much it is used.
 */
const MORE_APPS = [
  "hubspot",
  "airtable",
  "calendly",
  "whatsapp",
  "outlook",
  "discord",
  "youtube",
  "pinterest",
  "airbnb",
  "uber",
  "instacart",
  "venmo",
  "letterboxd",
  "reddit",
  "miro",
  "evernote",
];
/**
 * The chips over the grid: Popular, then the categories most people reach
 * for, each by the name the Apps page gives it.
 */
const CHIPS: [Chip, string][] = [
  ["popular", "Popular"],
  ...(["mail", "calendar", "notes", "tasks", "files"] as const).map(
    (id): [Chip, string] => [
      id,
      APP_CATEGORIES.find((category) => category.id === id)?.label ?? id,
    ],
  ),
];

/** A chip: Popular, or one category of the directory. */
type Chip = "popular" | AppCategory;

/**
 * How many apps a chip shows at first, and how many more join each time the
 * scroll nears the end: eight rows of three.
 */
const PAGE_SHOWN = 24;
/** How far below the scroll port the end of the list starts the next apps. */
const NEAR_END = "400px";
/** How many apps found on this computer show, most used first: two rows of three. */
const ON_THIS_COMPUTER_SHOWN = 6;
/** How many apps a search shows; a rarer one is a few more letters away. */
const RESULTS_SHOWN = 20;
/** How many places the apps a search means hold while the model is asked. */
const MEANT_SKELETONS = 4;

/**
 * Reads what the apps step shows while setup is on its earlier steps, so
 * the step opens drawn: the directory, the workspace's apps, and the apps
 * found on this computer (Launch Services and each app's icon, the slow
 * one). The same queries the step reads (`useDirectory`, `useOnThisMac`).
 */
export function useWarmAppsStep(isOn: boolean) {
  useQuery({
    ...rpcClient.apps.live.catalog.experimental_liveOptions(),
    enabled: isOn,
  });
  useQuery({
    ...rpcClient.workspace.apps.live.list.experimental_liveOptions(),
    enabled: isOn,
  });
  useQuery({
    ...rpcClient.apps.onThisMac.queryOptions({
      staleTime: Number.POSITIVE_INFINITY,
    }),
    enabled: isOn,
  });
}

/**
 * Which apps the person uses (frames "Which apps"): a search over the
 * directory, a row of chips under it, and the apps found on this computer
 * over a list of popular ones or of one category, which keeps going as it
 * scrolls, each app a tile that a press ticks. A search
 * the words don't answer asks the decision model for the apps it means, as
 * the Apps page's does. Continue puts the ticked ones aside to set up later
 * (`workspace.apps.addToSetUp`), where the agent picks them up. The AIs are left out,
 * since choosing AI covered them, and so are the apps the workspace has
 * already. The title, search and chips stay put while the apps scroll.
 */
export function AppsStep({
  isLast,
  onBack,
  onContinue,
  onFinish,
}: SetupStepProps) {
  const { entriesNamed, inCategory, listed, mineOf, more } = useDirectory();
  const [query, setQuery] = useState("");
  const typed = useDeferredValue(query.trim());
  const [picked, setPicked] = useState<string[]>([]);
  const [chip, setChip] = useState<Chip>("popular");
  const [shown, setShown] = useState(PAGE_SHOWN);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isOffered = (entry: CatalogEntry) =>
    entry.category !== "ai" && mineOf(entry).length === 0;
  const found = useOnThisMac(listed, mineOf);
  const inChip =
    chip === "popular"
      ? undefined
      : new Set(inCategory(chip).map((entry) => entry.slug));
  const onThisComputer = (found ?? [])
    .filter(
      ({ entry }) =>
        entry.category !== "ai" && (inChip?.has(entry.slug) ?? true),
    )
    .slice(0, ON_THIS_COMPUTER_SHOWN);
  const onThisComputerSlugs = new Set(
    onThisComputer.map(({ entry }) => entry.slug),
  );
  const offered = more.filter(isOffered);
  const chosen = [...POPULAR_APPS, ...MORE_APPS].flatMap((slug) => {
    const entry = offered.find((candidate) => candidate.slug === slug);
    return entry === undefined ? [] : [entry];
  });
  const browsable = (
    chip === "popular"
      ? [...chosen, ...offered.filter((entry) => !chosen.includes(entry))]
      : inCategory(chip).filter(isOffered)
  ).filter((entry) => !onThisComputerSlugs.has(entry.slug));
  const browsed = browsable.slice(0, shown);
  const hasMore = found !== undefined && browsable.length > browsed.length;
  // The next apps join as the end of the list nears the bottom of the
  // scroller, again after each, until the end is out of reach.
  useEffect(() => {
    const end = endRef.current;
    if (!hasMore || !end) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown((was) => was + PAGE_SHOWN);
        }
      },
      { root: scrollerRef.current, rootMargin: NEAR_END },
    );
    observer.observe(end);
    return () => {
      observer.disconnect();
    };
  }, [hasMore, shown]);

  const results =
    typed === ""
      ? []
      : searchDirectory(listed.filter(isOffered), typed).slice(
          0,
          RESULTS_SHOWN,
        );
  // A search the words don't answer ("todo list") goes to the decision
  // model once the typing settles, as the Apps page's does.
  const canAskMeaning = useDecisionModelAvailable(typed !== "");
  const asksMeaning =
    canAskMeaning === true &&
    typed.length >= MEANING_MIN_LENGTH &&
    results.length === 0;
  const settled = useDebouncedValue(typed, 300);
  const byMeaning = useQuery(
    rpcClient.workspace.apps.catalogByMeaning.queryOptions({
      enabled: asksMeaning && settled === typed,
      input: { query: settled },
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const isMeaningAnswered =
    asksMeaning && settled === typed && byMeaning.isFetched;
  const meant = isMeaningAnswered
    ? entriesNamed(byMeaning.data ?? [])
        .filter(isOffered)
        .slice(0, RESULTS_SHOWN)
    : [];

  const toggle = (slug: string) => {
    setPicked((was) =>
      was.includes(slug) ? was.filter((one) => one !== slug) : [...was, slug],
    );
  };
  const goOn = isLast ? onFinish : onContinue;
  const { isPending, mutate: addToSetUp } = useMutation(
    rpcClient.workspace.apps.addToSetUp.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t save the apps you picked", { cause: error });
      },
      onSuccess: goOn,
    }),
  );
  const tile = (entry: CatalogEntry, icon?: string) => (
    <AppTile
      icon={icon ?? entry.icon}
      isPicked={picked.includes(entry.slug)}
      key={entry.slug}
      name={entry.name}
      onToggle={() => {
        toggle(entry.slug);
        // The words that found this app are selected, so typing looks for the next.
        if (document.activeElement === searchRef.current) {
          searchRef.current?.select();
        }
      }}
      site={`https://${entry.domain}`}
    />
  );
  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };

  return (
    <SetupPage
      footer={
        <SetupFooter
          next={picked.length > 0 ? "primary" : "none"}
          onBack={onBack}
          onContinue={() => {
            addToSetUp({ services: picked });
          }}
          pending={isPending}
          skip={{ label: "Skip", onClick: goOn }}
        />
      }
      scrolls="content"
      subtitle="Pick the apps you use most, so you can work with them in your chats."
      title="Which apps do you use?"
    >
      <div className="mt-6 flex min-h-0 w-165 max-w-full flex-1 flex-col">
        <div className="group/search relative shrink-0">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground group-focus-within/search:text-foreground" />
          <input
            aria-label="Search apps"
            autoFocus
            className="h-10 w-full rounded-xl border bg-card pr-3.5 pl-10 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600/20 dark:bg-input/30 dark:focus-visible:border-brand-400"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }}
            placeholder={
              offered.length > 0
                ? `Search ${offered.length.toLocaleString(displayLocale)} apps`
                : "Search apps"
            }
            ref={searchRef}
            value={query}
          />
        </div>
        <div className="mt-3 flex shrink-0 gap-1.5">
          {CHIPS.map(([id, label]) => (
            <CategoryChip
              // While a search shows, no chip is on, and pressing one
              // leaves the search for that list.
              isOn={typed === "" && chip === id}
              key={id}
              onPress={() => {
                setQuery("");
                setChip(id);
                setShown(PAGE_SHOWN);
                if (scrollerRef.current) {
                  scrollerRef.current.scrollTop = 0;
                }
              }}
            >
              {label}
            </CategoryChip>
          ))}
        </div>
        {/* Clear of the edges, so a tile's focus ring isn't cut off. */}
        <div
          className="-mx-1 mt-1 min-h-0 flex-1 overflow-y-auto scroll-fade-y px-1 pb-1"
          ref={scrollerRef}
        >
          {typed !== "" ? (
            results.length > 0 ? (
              <Section label="Results">
                {results.map((entry) => tile(entry))}
              </Section>
            ) : asksMeaning && !isMeaningAnswered ? (
              <Section label="Results">
                {Array.from({ length: MEANT_SKELETONS }, (_, index) => (
                  <Skeleton className="h-13 rounded-xl" key={index} />
                ))}
              </Section>
            ) : meant.length > 0 ? (
              <Section label="Related">
                {meant.map((entry) => tile(entry))}
              </Section>
            ) : (
              <div className="mt-12 flex flex-col items-center gap-3">
                <p className="text-sm text-muted-foreground">
                  {noResultsFor(typed)}
                </p>
                <Button onClick={clearSearch} size="sm" variant="outline">
                  Clear search
                </Button>
              </div>
            )
          ) : (
            <>
              {onThisComputer.length > 0 && (
                <Section label={`On this ${osConventions().computerKind}`}>
                  {onThisComputer.map(({ entry, icon }) => tile(entry, icon))}
                </Section>
              )}
              <Section
                label={CHIPS.find(([id]) => id === chip)?.[1] ?? "Popular"}
              >
                {listed.length === 0 || found === undefined
                  ? Array.from({ length: PAGE_SHOWN }, (_, index) => (
                      <Skeleton className="h-13 rounded-xl" key={index} />
                    ))
                  : browsed.map((entry) => tile(entry))}
              </Section>
              {hasMore && <div aria-hidden className="h-px" ref={endRef} />}
            </>
          )}
        </div>
      </div>
    </SetupPage>
  );
}

/**
 * A labeled set of tiles, three to a row. The first sits close under the
 * chips; each after it leaves more room above its label, so the sets read
 * apart.
 */
function Section({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section className="pt-8 first:pt-5">
      <h2 className="pb-2.5 pl-0.5 text-xs font-medium text-muted-foreground">
        {label}
      </h2>
      <div className="grid grid-cols-3 gap-2">{children}</div>
    </section>
  );
}

/**
 * An app as a checkbox: its icon and name on one line, with a tick once
 * picked. Picked,
 * it takes the ground setup's picked rows have (`bg-setup-picked`, the model
 * step's) and a brand edge.
 */
function AppTile({
  icon,
  isPicked,
  name,
  onToggle,
  site,
}: {
  icon: string | undefined;
  isPicked: boolean;
  name: string;
  onToggle: () => void;
  site: string;
}) {
  return (
    <button
      aria-checked={isPicked}
      aria-label={name}
      className={cn(
        "flex h-13 min-w-0 items-center gap-3 rounded-xl border px-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isPicked
          ? "border-brand-600 bg-setup-picked dark:border-brand-400/70"
          : "bg-setup-tile shadow-xs hover:border-foreground/20",
      )}
      onClick={onToggle}
      // A click leaves the caret in the search.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      role="checkbox"
      type="button"
    >
      <AppIcon className="size-8 p-0.5" icon={icon} name={name} site={site} />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        {name}
      </span>
      {isPicked && (
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white dark:bg-brand-500">
          <CheckIcon className="size-3" weight="bold" />
        </span>
      )}
    </button>
  );
}

function CategoryChip({
  children,
  isOn,
  onPress,
}: {
  children: ReactNode;
  isOn: boolean;
  onPress: () => void;
}) {
  return (
    <button
      aria-pressed={isOn}
      className={cn(
        "h-7 shrink-0 rounded-full px-3 text-[13px] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isOn
          ? "bg-foreground/8 font-medium text-foreground"
          : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
      )}
      onClick={onPress}
      // A click leaves the caret in the search.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      type="button"
    >
      {children}
    </button>
  );
}
