import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  MEANING_MIN_LENGTH,
  useDirectory,
  useOnThisMac,
} from "@/client/components/window/apps-home";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { useDecisionModelAvailable } from "@/client/hooks/use-decision";
import { noResultsFor } from "@/client/lib/no-results";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  type AppCategory,
  searchDirectory,
} from "@instrument-org/shared/app-directory";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useRef, useState } from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];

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
 * What More apps adds after Popular, in order, before the rest of the
 * directory by how much it is used.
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
 * The chips over the grid, each by a short name so the row fits on one line:
 * Popular, then the categories most people reach for.
 */
const CHIPS = [
  ["popular", "Popular"],
  ["mail", "Mail"],
  ["calendar", "Calendar"],
  ["notes", "Notes"],
  ["tasks", "Tasks"],
  ["files", "Files"],
] satisfies [Chip, string][];

/** A chip: Popular, or one category of the directory. */
type Chip = "popular" | AppCategory;

/** How many apps a chip shows at first: four rows of four. */
const POPULAR_SHOWN = 16;
/** How many more each press of More apps shows: two rows of four. */
const MORE_SHOWN = 8;
/**
 * How many apps found on this computer show, most used first: two rows of
 * four, so the page fits the window's first size whole.
 */
const ON_THIS_COMPUTER_SHOWN = 8;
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
    ...rpcClient.apps.live.list.experimental_liveOptions(),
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
 * directory, the apps found on this computer, and a list of popular ones or
 * of one category, by a row of chips, that More apps lengthens, each app a
 * tile that a press ticks. A search
 * the words don't answer asks the decision model for the apps it means, as
 * the Apps page's does. Continue puts the ticked ones aside to set up later
 * (`apps.addToSetUp`), where the agent picks them up. The AIs are left out,
 * since choosing AI covered them, and so are the apps the workspace has
 * already. The title and search stay put while the apps scroll.
 */
export function AppsStep({
  isLast,
  onBack,
  onContinue,
  onFinish,
}: SetupStepProps) {
  const { inCategory, listed, mineOf, more } = useDirectory();
  const [query, setQuery] = useState("");
  const typed = useDeferredValue(query.trim());
  const [picked, setPicked] = useState<string[]>([]);
  const [chip, setChip] = useState<Chip>("popular");
  const [popularShown, setPopularShown] = useState(POPULAR_SHOWN);
  const moreRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const isOffered = (entry: CatalogEntry) =>
    entry.category !== "ai" && mineOf(entry).length === 0;
  const found = useOnThisMac(listed, mineOf);
  const onThisComputer = (found ?? [])
    .filter(({ entry }) => entry.category !== "ai")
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
  const popular = browsable.slice(0, popularShown);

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
    rpcClient.apps.catalogByMeaning.queryOptions({
      enabled: asksMeaning && settled === typed,
      input: { query: settled },
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const isMeaningAnswered =
    asksMeaning && settled === typed && byMeaning.isFetched;
  const meant = isMeaningAnswered
    ? (byMeaning.data ?? []).filter(isOffered).slice(0, RESULTS_SHOWN)
    : [];

  const toggle = (slug: string) => {
    setPicked((was) =>
      was.includes(slug) ? was.filter((one) => one !== slug) : [...was, slug],
    );
  };
  const goOn = isLast ? onFinish : onContinue;
  const { isPending, mutate: addToSetUp } = useMutation(
    rpcClient.apps.addToSetUp.mutationOptions({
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
          label={`Continue with ${picked.length} ${picked.length === 1 ? "app" : "apps"}`}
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
      subtitle={`Pick the ones you want ${APP_NAME} to work with.`}
      title="Which apps do you use?"
    >
      <div className="mt-5 flex min-h-0 w-185 max-w-full flex-1 flex-col">
        <div className="group/search relative shrink-0">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground group-focus-within/search:text-foreground" />
          <input
            aria-label="Search apps"
            autoFocus
            className="h-10 w-full rounded-xl border bg-card/70 pr-3.5 pl-10 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600/20 dark:bg-input/30 dark:focus-visible:border-brand-400"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }}
            placeholder={
              offered.length > 0
                ? `Search ${offered.length} apps`
                : "Search apps"
            }
            ref={searchRef}
            value={query}
          />
        </div>
        {/* Clear of the edges, so a tile's focus ring isn't cut off. */}
        <div className="-mx-1 mt-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1 scroll-fade-y">
          {typed !== "" ? (
            results.length > 0 ? (
              <>
                <ShelfHead>Results</ShelfHead>
                <TileGrid>{results.map((entry) => tile(entry))}</TileGrid>
              </>
            ) : asksMeaning && !isMeaningAnswered ? (
              <>
                <ShelfHead>Results</ShelfHead>
                <TileGrid>
                  {Array.from({ length: MEANT_SKELETONS }, (_, index) => (
                    <Skeleton className="h-13 rounded-xl" key={index} />
                  ))}
                </TileGrid>
              </>
            ) : meant.length > 0 ? (
              <>
                <ShelfHead>Related</ShelfHead>
                <TileGrid>{meant.map((entry) => tile(entry))}</TileGrid>
              </>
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
                <>
                  <ShelfHead>On this {osConventions().computerKind}</ShelfHead>
                  <TileGrid>
                    {onThisComputer.map(({ entry, icon }) => tile(entry, icon))}
                  </TileGrid>
                </>
              )}
              <div className="mt-3 flex gap-1.5">
                {CHIPS.map(([id, label]) => (
                  <CategoryChip
                    isOn={chip === id}
                    key={id}
                    onPress={() => {
                      setChip(id);
                      setPopularShown(POPULAR_SHOWN);
                    }}
                  >
                    {label}
                  </CategoryChip>
                ))}
              </div>
              <TileGrid>
                {listed.length === 0 || found === undefined
                  ? Array.from({ length: POPULAR_SHOWN }, (_, index) => (
                      <Skeleton className="h-13 rounded-xl" key={index} />
                    ))
                  : popular.map((entry) => tile(entry))}
              </TileGrid>
              {found !== undefined && browsable.length > popular.length && (
                <div className="mt-2 flex justify-center">
                  <Button
                    className="text-muted-foreground"
                    onClick={() => {
                      setPopularShown((shown) => shown + MORE_SHOWN);
                      // Brings the rows it added into view, the button
                      // still under them for another press.
                      requestAnimationFrame(() => {
                        moreRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "nearest",
                        });
                      });
                    }}
                    ref={moreRef}
                    size="sm"
                    variant="ghost"
                  >
                    More apps
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </SetupPage>
  );
}

function ShelfHead({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3.5 text-left text-sm text-muted-foreground">{children}</p>
  );
}

function TileGrid({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
      {children}
    </div>
  );
}

/**
 * An app as a checkbox: its icon and name, with a tick once picked. Picked,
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
        "relative flex h-13 min-w-0 items-center gap-3 rounded-xl border px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isPicked
          ? "border-brand-600 bg-setup-picked dark:border-brand-400/70"
          : "bg-setup-tile hover:border-foreground/20",
      )}
      onClick={onToggle}
      role="checkbox"
      type="button"
    >
      <AppIcon className="size-8" icon={icon} name={name} plate site={site} />
      <span className="line-clamp-2 pr-5 text-sm/4.5 font-medium">{name}</span>
      {isPicked && (
        <span className="absolute top-1/2 right-3 grid size-5 -translate-y-1/2 place-items-center rounded-full bg-brand-600 text-white dark:bg-brand-500">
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
        "h-7 rounded-full px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isOn
          ? "bg-foreground/8 font-medium text-foreground"
          : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
      )}
      onClick={onPress}
      type="button"
    >
      {children}
    </button>
  );
}
