import { keptAtom } from "@/client/lib/kept-state";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";

import { AppIcon } from "./app-icon";
import {
  readyShownFirst,
  setUpLineServices,
  setUpLineWords,
} from "./ready-to-set-up";
import { useReadyToSetUp } from "./use-ready-to-set-up";

/**
 * The services ready to set up when the person closed the line, so it stays
 * away until one turns up that it hasn't listed.
 */
const closedForAtom = keptAtom<string[]>(
  "view",
  "new-tab-set-up-closed.v1",
  [],
  (value, initial) =>
    Array.isArray(value) && value.every((slug) => typeof slug === "string")
      ? value
      : initial,
);

/** No services, one array while the directory is on its way. */
const NO_MARKS: never[] = [];

/**
 * The quiet line under a new tab's box while it is empty: the services
 * ready to set up (`useReadyToSetUp`, as the Apps page lists them), or only
 * the ones picked in setup while any are left, gray until the pointer is on it as the side
 * panel is. A press opens Apps' Ready to set up; the × under the pointer
 * closes it until something new is found.
 */
export function SetUpAppsLine({
  className,
  onOpen,
}: {
  className?: string;
  onOpen: () => void;
}) {
  const list = useQuery(
    rpcClient.apps.live.list.experimental_liveOptions(),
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
  const [closedFor, setClosedFor] = useAtom(closedForAtom);
  const services = ready && setUpLineServices(ready);
  if (
    ready === undefined ||
    services === undefined ||
    services.every((service) => closedFor.includes(service.entry.slug))
  ) {
    return null;
  }
  return (
    <div className={cn("flex justify-center", className)}>
      <div className="group/set-up flex h-8 max-w-full min-w-0 items-center rounded-full text-[13px] text-muted-foreground opacity-85 grayscale hover:bg-foreground/5 hover:text-foreground/80 hover:opacity-100 hover:grayscale-0 has-focus-visible:opacity-100 has-focus-visible:grayscale-0">
        <button
          className="flex h-full min-w-0 cursor-default items-center gap-2 rounded-full pr-1 pl-3 outline-none"
          onClick={onOpen}
          type="button"
        >
          <span className="flex shrink-0 items-center gap-1">
            {readyShownFirst(services).map(({ entry, icon }) => (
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
          <span className="truncate">{setUpLineWords(services)}</span>
          <CaretRightIcon className="size-3 shrink-0 opacity-60" />
        </button>
        <button
          aria-label="Close"
          className="mr-1.5 grid size-5 shrink-0 cursor-default place-items-center rounded-full opacity-0 outline-none group-hover/set-up:opacity-100 hover:bg-foreground/10 focus-visible:opacity-100"
          onClick={() => {
            setClosedFor(ready.map((service) => service.entry.slug));
          }}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    </div>
  );
}
