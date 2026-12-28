import { openBuiltInPage } from "@/client/atoms/page-requests";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SCREEN_ROUTES } from "@/shared/window/window-href";
import { useQuery } from "@tanstack/react-query";

import { DeveloperMenu } from "./developer-menu";
import { useBuildFacts } from "./use-build-facts";

/**
 * A released build's version under the person's name in developer mode,
 * opening the developer's menu. Amber while something is unusual, which the
 * menu opens with: errors the app has captured, or an API server other than
 * production. The sidebar's foot has room for the version alone.
 */
export function DeveloperVersion({ className }: { className?: string }) {
  const { otherApi, version } = useBuildFacts();
  const { data: errors } = useQuery(
    rpcClient.utils.live.exceptions.experimental_liveOptions({}),
  );
  const errorCount = errors?.total ?? 0;
  if (version === undefined) {
    return null;
  }
  return (
    <DeveloperMenu
      onOpenDebugPages={() => {
        openBuiltInPage(SCREEN_ROUTES.debug);
      }}
      sideOffset={24}
    >
      <button
        aria-label={[
          `Version ${version}`,
          errorCount > 0 &&
            `${errorCount} ${errorCount === 1 ? "error" : "errors"}`,
          otherApi && `${otherApi} API server`,
        ]
          .filter(Boolean)
          .join(", ")}
        className={cn(
          "flex h-4 items-center rounded-sm px-1 font-mono text-[11px] leading-none whitespace-nowrap hover:bg-foreground/8 aria-expanded:bg-foreground/8",
          errorCount > 0 || otherApi !== undefined
            ? "text-warning-700 dark:text-warning-300"
            : "text-dev-700 dark:text-dev-300",
          className,
        )}
        type="button"
      >
        <span className="min-w-0 truncate">{version}</span>
      </button>
    </DeveloperMenu>
  );
}
