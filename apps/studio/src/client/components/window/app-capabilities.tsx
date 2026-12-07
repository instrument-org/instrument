import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { rpcClient } from "@/client/rpc/client";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { type Capability, capabilitiesOf } from "./app-capabilities-model";

/** How many of a group show before the rest wait behind "Show more". */
const SHOWN = 6;

/** How long an app's list of actions is reused: it changes only when the app ships a new version. */
const KEPT_MS = 30 * 60_000;

/**
 * What a connected app lets Instrument do, read from the actions the app
 * itself lists: what it can find there and what it can do there, in words.
 * Nothing runs; the list is read once and kept.
 */
export function AppCapabilities({
  hasDetails = true,
  name,
  onMore,
  onPick,
  onRun,
  shown = SHOWN,
  slug,
}: {
  /** Whether each row carries the app's own first sentence under its label. */
  hasDetails?: boolean;
  name: string;
  /** What "Show more" does, where it opens somewhere else; without it the list unfolds in place. */
  onMore?: () => void;
  /** What a press on an action does with it. */
  onPick: (item: Capability) => void;
  /** Runs a look-up that takes nothing it must be given, from a button on its row. */
  onRun?: (item: Capability) => void;
  /** How many of a group show before the rest wait behind "Show more". */
  shown?: number;
  slug: string;
}) {
  const tools = useQuery({
    ...rpcClient.apps.inspect.queryOptions({ input: { slug } }),
    gcTime: KEPT_MS,
    staleTime: KEPT_MS,
  });

  if (tools.isError) {
    return (
      <section>
        <p className="text-[13px] text-muted-foreground">
          Couldn’t load {name}’s actions.{" "}
          <button
            className="underline hover:text-foreground disabled:opacity-60"
            disabled={tools.isFetching}
            onClick={() => void tools.refetch()}
            type="button"
          >
            Try again
          </button>
        </p>
      </section>
    );
  }
  const capabilities = tools.data ? capabilitiesOf(tools.data) : undefined;
  if (
    capabilities &&
    capabilities.finds.length === 0 &&
    capabilities.does.length === 0
  ) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {name} doesn’t list any actions.
      </p>
    );
  }

  return (
    <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
      {capabilities ? (
        <>
          {capabilities.finds.length > 0 ? (
            <Group
              hasDetails={hasDetails}
              items={capabilities.finds}
              label="Look up"
              onMore={onMore}
              onPick={onPick}
              onRun={onRun}
              shown={shown}
            />
          ) : null}
          {capabilities.does.length > 0 ? (
            <Group
              hasDetails={hasDetails}
              items={capabilities.does}
              label="Change"
              onMore={onMore}
              onPick={onPick}
              shown={shown}
            />
          ) : null}
        </>
      ) : (
        <>
          <SkeletonGroup />
          <SkeletonGroup />
        </>
      )}
    </div>
  );
}

function Group({
  hasDetails,
  items,
  label,
  onMore,
  onPick,
  onRun,
  shown: count,
}: {
  hasDetails: boolean;
  items: Capability[];
  label: string;
  onMore: (() => void) | undefined;
  onPick: (item: Capability) => void;
  onRun?: ((item: Capability) => void) | undefined;
  shown: number;
}) {
  const [isAll, setIsAll] = useState(false);
  // Held back only when a few would be left over, since a button that shows
  // one or two more costs as much room as the rows it hides.
  const folds = items.length > count + 2;
  const shown = folds && !isAll ? items.slice(0, count) : items;
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs text-muted-foreground">{label}</p>
      {/* One quiet list per group, each row handed to `onPick`. */}
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60">
        {shown.map((item) => (
          <li className="group/row flex min-w-0 items-center" key={item.name}>
            <button
              className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-accent/50"
              onClick={() => {
                onPick(item);
              }}
              title={item.detail}
              type="button"
            >
              <span className="block truncate text-[13px] leading-5">
                {item.label}
              </span>
              {hasDetails && item.detail ? (
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {item.detail}
                </span>
              ) : null}
            </button>
            {onRun && item.runsAsIs ? (
              <ToolbarTooltip label="Run">
                <Button
                  aria-label={`Run ${item.label}`}
                  className="mr-1.5 size-7 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                  onClick={() => {
                    onRun(item);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <PlayIcon />
                </Button>
              </ToolbarTooltip>
            ) : null}
          </li>
        ))}
        {folds ? (
          <li>
            <button
              className="w-full px-3 py-2 text-left text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              onClick={() => {
                if (onMore) {
                  onMore();
                } else {
                  setIsAll((value) => !value);
                }
              }}
              type="button"
            >
              {isAll ? "Show fewer" : `Show ${items.length - count} more`}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function SkeletonGroup() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-3 w-12" />
      {["w-1/2", "w-2/3", "w-2/5", "w-3/5"].map((width) => (
        <div className="flex flex-col gap-1.5" key={width}>
          <Skeleton className={`h-3.5 ${width}`} />
          <Skeleton className="h-3 w-5/6" />
        </div>
      ))}
    </div>
  );
}
