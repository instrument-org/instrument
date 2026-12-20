import { Button } from "@/client/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { GaugeIcon } from "@phosphor-icons/react/Gauge";
import { useMutation, useQuery } from "@tanstack/react-query";

/** The tabs' pages that keep using a lot of CPU, as main last said. */
export function useBusyPages(): readonly BrowserTargetId[] {
  const { data } = useQuery(
    rpcClient.browser.live.busyPages.experimental_liveOptions(),
  );
  return data ?? [];
}

/** Whether any of the pages behind `targets` keeps using a lot of CPU. */
export function isAnyBusy(
  busy: readonly BrowserTargetId[],
  targets: readonly BrowserTargetId[],
): boolean {
  return targets.some((target) => busy.includes(target));
}

/** The mark's ink, an amber that reads on the sidebar and on a tab. */
const BUSY_INK = "text-warning-700 dark:text-warning-300";

/**
 * The mark on a tab or a tab group's row whose page keeps using a lot of
 * CPU, where the speaker goes, saying what is wrong in its tooltip.
 */
export function BusyPageMark({
  className,
  iconClassName = "size-3.5",
}: {
  className?: string;
  iconClassName?: string;
}) {
  const label = `This webpage is using significant energy. Closing it may improve the responsiveness of your ${osConventions().computerKind}.`;
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <span
          aria-label={label}
          className={cn(
            "grid shrink-0 place-items-center",
            BUSY_INK,
            className,
          )}
          role="img"
        >
          <GaugeIcon className={iconClassName} weight="bold" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** A page's site as the bar names it: its host, less `www.`. */
function siteOf(url: null | string | undefined): string {
  try {
    return new URL(url ?? "").hostname.replace(/^www\./, "") || "This page";
  } catch {
    return "This page";
  }
}

/**
 * The bar under the toolbar over a busy page, once the person opens its tab:
 * Keep running hides it and the page's mark until the page loads another
 * document, Reload loads it again, and Close tab closes it.
 */
export function BusyPageBar({
  onClose,
  onDismiss,
  onReload,
  targetId,
  url,
}: {
  /** Closes the page's tab; none where the page is not a tab's of its own. */
  onClose: (() => void) | undefined;
  /** Takes the bar down. */
  onDismiss: () => void;
  onReload: () => void;
  targetId: BrowserTargetId;
  url: null | string | undefined;
}) {
  const keepRunning = useMutation(
    rpcClient.browser.keepBusyPage.mutationOptions(),
  );
  return (
    <div
      className="flex h-10 shrink-0 items-center gap-2 border-b border-warning-300/60 bg-warning-50 pr-2 pl-3 text-sm dark:border-warning-500/30 dark:bg-warning-500/10"
      role="status"
    >
      <GaugeIcon className={cn("size-4 shrink-0", BUSY_INK)} weight="bold" />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {siteOf(url)} is using significant energy
      </span>
      <Button
        onClick={() => {
          keepRunning.mutate({ targetId });
          onDismiss();
        }}
        size="sm"
        variant="ghost"
      >
        Keep running
      </Button>
      <Button
        onClick={() => {
          onReload();
          onDismiss();
        }}
        size="sm"
        variant="ghost"
      >
        Reload
      </Button>
      {onClose && (
        <Button onClick={onClose} size="sm" variant="brand">
          Close tab
        </Button>
      )}
    </div>
  );
}
