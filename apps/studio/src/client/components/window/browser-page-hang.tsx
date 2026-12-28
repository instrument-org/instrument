import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import { DefaultButton } from "@/client/components/ui/answer-buttons";
import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { cn } from "@/client/lib/utils";
import { Button } from "@/client/components/ui/button";
import { OverPage } from "@/client/components/window/browser-page-dialog";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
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
 * The question over a page that stopped answering the person, the way a
 * browser asks over a hung tab, with the page in view under it as it froze
 * (`OverPage` places it, as it does a page's own dialog). It may answer yet:
 * Wait, the default as in Chrome, gives it more time, and Reload ends its
 * renderer, after which the panel opens the page again as it does after a
 * crash.
 */
export function PageHangDialog({
  inFloatingHost,
  isVisible,
  pageUrl,
  targetId,
}: {
  inFloatingHost?: boolean;
  isVisible: boolean;
  /** The page's address, whose site the question names. */
  pageUrl: null | string;
  targetId: BrowserTargetId;
}) {
  const wait = useMutation(rpcClient.browser.waitForHungPage.mutationOptions());
  const reload = useMutation(
    rpcClient.browser.reloadHungPage.mutationOptions(),
  );
  const pending = wait.isPending || reload.isPending;
  const site = pageUrl ? URL.parse(pageUrl)?.host : undefined;
  return (
    <OverPage inFloatingHost={inFloatingHost} isVisible={isVisible}>
      <div
        className="absolute inset-0 z-20 flex items-center justify-center p-6"
        role="presentation"
      >
        <form
          aria-label={TITLE}
          className={cn(
            dialogSurface,
            "w-full max-w-85 space-y-4 rounded-2xl bg-popover p-5",
          )}
          onKeyDown={pressDefaultOnReturn}
          onSubmit={(event) => {
            event.preventDefault();
            wait.mutate({ targetId });
          }}
          role="alertdialog"
        >
          <div className="space-y-1 text-sm">
            <p className="font-semibold">{TITLE}</p>
            <p className="break-words text-muted-foreground">
              {site
                ? `You can wait for ${site} to respond, or reload the page.`
                : "You can wait for the page to respond, or reload it."}{" "}
              Reloading loses anything you typed on it.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              disabled={pending}
              onClick={() => {
                reload.mutate({ targetId });
              }}
              type="button"
              variant="outline"
            >
              Reload
            </Button>
            <DefaultButton autoFocus disabled={pending} type="submit">
              Wait
            </DefaultButton>
          </div>
        </form>
      </div>
    </OverPage>
  );
}
