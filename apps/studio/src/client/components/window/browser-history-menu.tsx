import { PageFavicon } from "@/client/components/favicon";
import { RelativeTime } from "@/client/components/relative-time";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/client/components/ui/dropdown-menu";
import { useWindow } from "@/client/components/window/context";
import { SCREEN_ROUTES } from "@/client/components/window/window-href";
import { useRecentPages } from "@/client/hooks/use-browser-history";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";

import { shownAddress } from "./omnibar-match";

/** How many pages the menu shows, as a browser's History menu does. */
const SHOWN = 8;

/**
 * A page menu's History: the pages visited lately, each opened in this tab,
 * then all of them, which is History showing websites. Read only while
 * the submenu is open.
 */
export function BrowserHistoryMenu({
  onOpen,
}: {
  onOpen: (url: string) => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <ClockCounterClockwiseIcon className="size-4" />
        History
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-72">
        <HistoryRows onOpen={onOpen} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function HistoryRows({ onOpen }: { onOpen: (url: string) => void }) {
  const visited = useRecentPages({ limit: SHOWN });
  const { openScreen } = useWindow();
  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">
        Recent pages
      </DropdownMenuLabel>
      {visited.length === 0 ? (
        <DropdownMenuItem disabled>No pages yet</DropdownMenuItem>
      ) : (
        visited.map((page) => (
          <DropdownMenuItem
            key={page.url}
            onSelect={() => {
              onOpen(page.url);
            }}
          >
            <PageFavicon
              favicon={page.favicon}
              hasTooltip={false}
              url={page.url}
            />
            <span className="min-w-0 flex-1 truncate">
              {page.title || shownAddress(page.url)}
            </span>
            <RelativeTime
              className="shrink-0 text-xs text-muted-foreground tabular-nums"
              date={new Date(page.at)}
              tooltip={false}
            />
          </DropdownMenuItem>
        ))
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() => {
          openScreen(`${SCREEN_ROUTES.activity}?show=pages`, {
            gesture: "browserPage",
          });
        }}
      >
        Show All History
      </DropdownMenuItem>
    </>
  );
}
