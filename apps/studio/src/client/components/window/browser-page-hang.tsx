import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { cn } from "@/client/lib/utils";
import { Button } from "@/client/components/ui/button";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { useMutation, useQuery } from "@tanstack/react-query";

/** Whether a tab's page stopped answering the person. */
export function useGuestPageHang(targetId: BrowserTargetId | null): boolean {
  const { data } = useQuery(
    rpcClient.browser.live.pageHangs.experimental_liveOptions(),
  );
  return targetId !== null && (data?.includes(targetId) ?? false);
}

const TITLE = "This page isn’t responding";

/**
 * The card over a page that stopped answering the person, the way a browser
 * asks over a hung tab. The panel parks the page while it shows, since a
 * page stands over everything its tab draws (`browser-pool.ts`). It may
 * answer yet: Wait gives it more time, and Reload ends its renderer, after
 * which the panel opens the page again as it does after a crash.
 */
export function PageHangCard({ targetId }: { targetId: BrowserTargetId }) {
  const wait = useMutation(rpcClient.browser.waitForHungPage.mutationOptions());
  const reload = useMutation(
    rpcClient.browser.reloadHungPage.mutationOptions(),
  );
  const pending = wait.isPending || reload.isPending;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
      <div
        aria-label={TITLE}
        className={cn(
          dialogSurface,
          "pointer-events-auto flex w-full max-w-sm flex-col items-center gap-3 rounded-xl bg-popover p-5 text-center",
        )}
        role="alertdialog"
      >
        <WarningCircleIcon className="size-8 text-muted-foreground" />
        <p className="text-base font-medium text-foreground">{TITLE}</p>
        <div className="flex gap-2">
          <Button
            disabled={pending}
            onClick={() => {
              wait.mutate({ targetId });
            }}
            size="sm"
            variant="outline"
          >
            Wait
          </Button>
          <Button
            disabled={pending}
            onClick={() => {
              reload.mutate({ targetId });
            }}
            size="sm"
            variant="outline"
          >
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}
