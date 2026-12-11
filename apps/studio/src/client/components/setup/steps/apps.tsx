import { Skeleton } from "@/client/components/ui/skeleton";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  useDirectory,
  useOnThisMac,
} from "@/client/components/window/apps-home";
import { noResultsFor } from "@/client/lib/no-results";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { searchDirectory } from "@instrument-org/shared/app-directory";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useState } from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];

/**
 * The well-known apps the step offers under Popular, by directory slug, in
 * order: ones most people know on sight, each drawn by a mark that reads
 * at tile size. One found on this computer shows there instead, and the
 * first `POPULAR_SHOWN` of the rest show.
 */
export const POPULAR_APPS = [
  "slack",
  "notion",
  "figma",
  "linear",
  "asana",
  "trello",
  "todoist",
  "dropbox",
  "zoom",
  "github",
  "spotify",
  "hubspot",
  "airtable",
  "calendly",
  "whatsapp",
  "outlook",
];
/** How many apps Popular shows: three rows of four. */
const POPULAR_SHOWN = 12;
/**
 * How many apps found on this computer show, most used first: two rows of
 * four, so the page fits the window's first size whole.
 */
const ON_THIS_COMPUTER_SHOWN = 8;
/** How many apps a search shows; a rarer one is a few more letters away. */
const RESULTS_SHOWN = 20;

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
 * directory, the apps found on this computer, and a short list of popular
 * ones, each app a tile that a press ticks. Continue puts the ticked ones
 * aside to set up later (`apps.addToSetUp`), where the agent picks them up.
 * The AIs are left out, since choosing AI covered them, and so are the apps
 * the workspace has already.
 */
export function AppsStep({
  isLast,
  onBack,
  onContinue,
  onFinish,
}: SetupStepProps) {
  const { listed, mineOf, more } = useDirectory();
  const [query, setQuery] = useState("");
  const typed = useDeferredValue(query.trim());
  const [picked, setPicked] = useState<string[]>([]);
  const isOffered = (entry: CatalogEntry) =>
    entry.category !== "ai" && mineOf(entry).length === 0;
  const found = useOnThisMac(listed, mineOf);
  const onThisComputer = (found ?? [])
    .filter(({ entry }) => entry.category !== "ai")
    .slice(0, ON_THIS_COMPUTER_SHOWN);
  const onThisComputerSlugs = new Set(
    onThisComputer.map(({ entry }) => entry.slug),
  );
  const popular = POPULAR_APPS.flatMap((slug) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined ||
      !isOffered(entry) ||
      onThisComputerSlugs.has(slug)
      ? []
      : [entry];
  }).slice(0, POPULAR_SHOWN);
  const results =
    typed === ""
      ? []
      : searchDirectory(listed.filter(isOffered), typed).slice(
          0,
          RESULTS_SHOWN,
        );
  const offeredCount = more.filter(isOffered).length;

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
      subtitle={`Pick the ones you want ${APP_NAME} to work with.`}
      title="Which apps do you use?"
    >
      <div className="mt-6 w-185 max-w-full">
        <div className="group/search relative">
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
              offeredCount > 0 ? `Search ${offeredCount} apps` : "Search apps"
            }
            value={query}
          />
        </div>
        {typed !== "" ? (
          <>
            <ShelfHead>Results</ShelfHead>
            {results.length === 0 ? (
              <p className="mt-2.5 text-left text-sm text-muted-foreground">
                {noResultsFor(typed)}
              </p>
            ) : (
              <TileGrid>{results.map((entry) => tile(entry))}</TileGrid>
            )}
          </>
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
            <ShelfHead>Popular</ShelfHead>
            <TileGrid>
              {listed.length === 0 || found === undefined
                ? Array.from({ length: POPULAR_SHOWN }, (_, index) => (
                    <Skeleton className="h-14 rounded-xl" key={index} />
                  ))
                : popular.map((entry) => tile(entry))}
            </TileGrid>
          </>
        )}
      </div>
    </SetupPage>
  );
}

function ShelfHead({ children }: { children: ReactNode }) {
  return (
    <p className="mt-5 text-left text-sm text-muted-foreground">{children}</p>
  );
}

function TileGrid({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2.5">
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
        "relative flex h-14 min-w-0 items-center gap-3 rounded-xl border px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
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
