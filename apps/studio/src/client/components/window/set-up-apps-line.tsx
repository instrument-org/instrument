import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { keptAtom, takeKept } from "@/client/lib/kept-state";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { isEqual } from "radashi";
import { useLayoutEffect } from "react";
import { z } from "zod";

import { AppIcon } from "./app-icon";
import { useGroupTab } from "./group-tab";
import { setUpLineServices, setUpLineWords } from "./ready-to-set-up";
import {
  closeSetUpLine,
  NO_TURNS,
  pressSetUpLine,
  type SetUpLineTurns,
  showSetUpLine,
} from "./set-up-line-turns";
import { useReadyToSetUp } from "./use-ready-to-set-up";

const TurnsSchema = z.object({
  closes: z.number(),
  daysShown: z.array(z.string()),
  hiddenUntil: z.number(),
  named: z.array(z.string()),
});

const turnsAtom = keptAtom<SetUpLineTurns>(
  "view",
  "new-tab-set-up-turns.v1",
  NO_TURNS,
  (value, initial) => {
    const parsed = TurnsSchema.safeParse(value);
    return parsed.success ? parsed.data : initial;
  },
);

/** What the line names in each tab it came up in, and when it last did, so a tab keeps its services. */
const namedInTabsAtom = atom<
  Readonly<Record<string, { at: number; names: readonly string[] }>>
>({});

/** Counts the line as on screen in a tab, settling what it names there. */
const showAtom = atom(
  null,
  (get, set, { ready, tabId }: { ready: readonly string[]; tabId: string }) => {
    const now = Date.now();
    const kept = get(turnsAtom);
    // An earlier build kept the services the line was closed for and no
    // date, so its close counts from here.
    const closedFor = takeKept("view", "new-tab-set-up-closed.v1");
    const before =
      Array.isArray(closedFor) && closedFor.length > 0
        ? closeSetUpLine(kept, now)
        : kept;
    const { names, turns } = showSetUpLine(before, {
      held: get(namedInTabsAtom)[tabId]?.names ?? [],
      now,
      ready,
    });
    if (!isEqual(turns, kept)) {
      set(turnsAtom, turns);
    }
    set(namedInTabsAtom, (all) => ({ ...all, [tabId]: { at: now, names } }));
  },
);

/** How long the answer to which Mac apps were opened lately is good for. */
const OPENED_STALE_MS = 60 * 60 * 1000;

/** No services, one array while the directory is on its way. */
const NO_MARKS: never[] = [];

/**
 * The quiet line under a new tab's box while it is empty: two of the
 * services ready to set up that the person uses (`setUpLineServices`), the
 * next two in each new tab (`showSetUpLine`), gray until the pointer is on it
 * as the side panel is. A press opens Apps' Ready to set up; the × under the
 * pointer hides the line for a while.
 */
export function SetUpAppsLine({
  className,
  onOpen,
  tabId,
}: {
  className?: string;
  onOpen: () => void;
  tabId: string;
}) {
  const list = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  ).data;
  const catalog = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  ).data;
  const apps = (list?.apps ?? []).filter((app) => app.neverConnected !== true);
  const { ready } = useReadyToSetUp({
    apps: list?.apps,
    isRead: list !== undefined && catalog !== undefined,
    listed: catalog ?? NO_MARKS,
    mineOf: (entry) => apps.filter((app) => app.service === entry.slug),
    toSetUp: list?.toSetUp,
  });
  const opened = useQuery(
    rpcClient.apps.openedOnThisMac.queryOptions({ staleTime: OPENED_STALE_MS }),
  );
  // A service both installed and used in this browser is listed as installed.
  const inBrowser = useQuery(rpcClient.apps.fromBrowser.queryOptions()).data;
  const services =
    ready === undefined || opened.isPending
      ? undefined
      : setUpLineServices(ready, {
          usedLately: [
            ...(opened.data ?? []),
            ...(inBrowser ?? []).map(({ slug }) => slug),
          ],
        });
  const isActive = useIsActiveTab();
  const isShown = (useGroupTab()?.isShown ?? true) && isActive;
  const show = useSetAtom(showAtom);
  const readyKey = services?.map(({ entry }) => entry.slug).join("\n");
  useLayoutEffect(() => {
    if (isShown && readyKey !== undefined) {
      show({ ready: readyKey === "" ? [] : readyKey.split("\n"), tabId });
    }
  }, [isShown, readyKey, show, tabId]);
  const [turns, setTurns] = useAtom(turnsAtom);
  const here = useAtomValue(namedInTabsAtom)[tabId];
  const named =
    here === undefined || here.at < turns.hiddenUntil
      ? []
      : here.names.flatMap(
          (slug) => services?.find(({ entry }) => entry.slug === slug) ?? [],
        );
  if (named.length === 0) {
    return null;
  }
  return (
    <div className={cn("flex justify-center", className)}>
      <div className="group/set-up flex h-8 max-w-full min-w-0 items-center rounded-full text-[13px] text-muted-foreground opacity-85 grayscale hover:bg-foreground/5 hover:text-foreground/80 hover:opacity-100 hover:grayscale-0 has-focus-visible:opacity-100 has-focus-visible:grayscale-0">
        <button
          className="flex h-full min-w-0 cursor-default items-center gap-2 rounded-full pr-1 pl-3 outline-none"
          onClick={() => {
            setTurns(pressSetUpLine);
            onOpen();
          }}
          type="button"
        >
          <span className="flex shrink-0 items-center gap-1">
            {named.map(({ entry, icon }) => (
              <AppIcon
                className="size-4"
                icon={icon ?? entry.icon}
                key={entry.slug}
                name={entry.name}
                site={`https://${entry.domain}`}
                size="sm"
              />
            ))}
          </span>
          <span className="truncate">{setUpLineWords(named)}</span>
          <CaretRightIcon className="size-3 shrink-0 opacity-60" />
        </button>
        <button
          aria-label="Close"
          className="mr-1.5 grid size-5 shrink-0 cursor-default place-items-center rounded-full opacity-0 outline-none group-hover/set-up:opacity-100 hover:bg-foreground/10 focus-visible:opacity-100"
          onClick={() => {
            setTurns((was) => closeSetUpLine(was, Date.now()));
          }}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    </div>
  );
}
