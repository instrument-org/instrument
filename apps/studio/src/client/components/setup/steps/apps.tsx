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
import {
  APP_CATEGORIES,
  type AppCategory,
  searchDirectory,
} from "@instrument-org/shared/app-directory";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useState } from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];

/**
 * The categories whose chips show before More, each by a short name so the
 * row fits on one line; the chips More shows take the directory's names.
 */
const FIRST_CHIPS: Partial<Record<AppCategory, string>> = {
  mail: "Mail",
  calendar: "Calendar",
  notes: "Notes",
  tasks: "Tasks",
  files: "Files",
};
/**
 * How many apps found on this computer show, most used first: two rows of
 * four, so the categories stay in view. The rest are under their category.
 */
const ON_THIS_COMPUTER_SHOWN = 8;
/** How many apps Popular shows: three rows of four. */
const POPULAR_SHOWN = 12;
/** How many apps a category or a search shows; a rarer one is a search away. */
const LIST_SHOWN = 24;

/** A chip: Popular, or one category of the directory. */
type Chip = "popular" | AppCategory;

/**
 * Which apps the person uses (frames "Which apps"): a search over the
 * directory, the apps found on this computer, and the directory by category,
 * each app a tile that a press ticks. Continue puts the ticked ones aside to
 * set up later (`apps.addToSetUp`), where the agent picks them up. The AIs
 * are left out, since choosing AI covered them, and so are the apps the
 * workspace has already.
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
  const [chip, setChip] = useState<Chip>("popular");
  const [isMoreShown, setIsMoreShown] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const isOffered = (entry: CatalogEntry) =>
    entry.category !== "ai" && mineOf(entry).length === 0;
  const onThisComputer = (useOnThisMac(listed, mineOf) ?? [])
    .filter(({ entry }) => entry.category !== "ai")
    .slice(0, ON_THIS_COMPUTER_SHOWN);
  const offered = more.filter(isOffered);
  const found = new Set(onThisComputer.map(({ entry }) => entry.slug));
  const shown =
    typed !== ""
      ? searchDirectory(listed.filter(isOffered), typed).slice(0, LIST_SHOWN)
      : chip === "popular"
        ? offered
            .filter((entry) => !found.has(entry.slug))
            .slice(0, POPULAR_SHOWN)
        : inCategory(chip).filter(isOffered).slice(0, LIST_SHOWN);
  const categories = APP_CATEGORIES.map(({ id }) => id).filter(
    (id) => id !== "ai" && inCategory(id).some(isOffered),
  );
  const chips: Chip[] = [
    "popular",
    ...categories.filter((id) => id in FIRST_CHIPS || isMoreShown),
  ];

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
      <div className="mt-8 w-185 max-w-full">
        <div className="group/search relative">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground group-focus-within/search:text-foreground" />
          <input
            aria-label="Search apps"
            autoFocus
            className="h-10 w-full rounded-xl border bg-card/70 pr-3.5 pl-10 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600/20 dark:bg-input/30"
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
            value={query}
          />
        </div>
        {typed !== "" ? (
          <>
            <ShelfHead>Results</ShelfHead>
            {shown.length === 0 ? (
              <p className="mt-3 text-left text-sm text-muted-foreground">
                {noResultsFor(typed)}
              </p>
            ) : (
              <TileGrid>{shown.map((entry) => tile(entry))}</TileGrid>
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
            <div className="mt-6 flex flex-wrap gap-2">
              {chips.map((id) => (
                <CategoryChip
                  isOn={chip === id}
                  key={id}
                  onPress={() => {
                    setChip(id);
                  }}
                >
                  {id === "popular"
                    ? "Popular"
                    : (FIRST_CHIPS[id] ??
                      APP_CATEGORIES.find((category) => category.id === id)
                        ?.label)}
                </CategoryChip>
              ))}
              {!isMoreShown && chips.length < categories.length + 1 && (
                <CategoryChip
                  isOn={false}
                  onPress={() => {
                    setIsMoreShown(true);
                  }}
                >
                  More
                </CategoryChip>
              )}
            </div>
            {listed.length === 0 ? (
              <TileGrid>
                {Array.from({ length: POPULAR_SHOWN }, (_, index) => (
                  <Skeleton className="h-17 rounded-2xl" key={index} />
                ))}
              </TileGrid>
            ) : (
              <TileGrid>{shown.map((entry) => tile(entry))}</TileGrid>
            )}
          </>
        )}
      </div>
    </SetupPage>
  );
}

function ShelfHead({ children }: { children: ReactNode }) {
  return (
    <p className="mt-6 text-left text-sm text-muted-foreground">{children}</p>
  );
}

function TileGrid({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
      {children}
    </div>
  );
}

/** An app as a checkbox: its icon and name, with a tick once picked. */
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
        "relative flex h-17 min-w-0 items-center gap-3 rounded-2xl border px-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isPicked
          ? "border-brand-600 bg-card shadow-sm ring-2 ring-brand-600/20"
          : "bg-card/60 hover:bg-card dark:bg-setup-tile",
      )}
      onClick={onToggle}
      role="checkbox"
      type="button"
    >
      <AppIcon className="size-9" icon={icon} name={name} plate site={site} />
      <span className="line-clamp-2 pr-5 text-sm/4.5 font-medium">{name}</span>
      {isPicked && (
        <span className="absolute top-2.5 right-2.5 grid size-5 place-items-center rounded-full bg-brand-600 text-white">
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
        "rounded-full border px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isOn
          ? "border-foreground bg-foreground text-background"
          : "bg-card hover:bg-accent",
      )}
      onClick={onPress}
      type="button"
    >
      {children}
    </button>
  );
}
