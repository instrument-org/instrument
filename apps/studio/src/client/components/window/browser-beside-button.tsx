import { TOOLBAR_OUTLINED_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { cn } from "@/client/lib/utils";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { use } from "react";

import { NewTabBesideContext } from "./group-tab";
import { usePaneTop } from "./pane-top";

/**
 * Browser at the end of a chat's or a task's head, its one word button and
 * the twin of a page's Chat (`ChatBesideButton`): the browser's start page
 * beside the tab. A group already split has none. A head narrower than 36rem
 * (its `@container/head`) leaves it out for the title's sake, since the globe
 * alone would not say what it opens.
 */
export function BrowserBesideButton() {
  const onNewTabBeside = use(NewTabBesideContext);
  const top = usePaneTop();
  if (!onNewTabBeside) {
    return null;
  }
  return (
    <ToolbarTooltip
      chord="newTabInSplit"
      // copy: jeremy
      label="Open Browser in Split"
    >
      <button
        aria-label="Browser"
        className={cn(
          TOOLBAR_OUTLINED_BUTTON_CLASSNAME,
          "cursor-default pr-2.5 pl-2 @max-xl/head:hidden",
          // As far from the pane's corner as Chat stands on a page's row.
          top && "mr-0.5",
        )}
        onClick={onNewTabBeside}
        type="button"
      >
        <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" />
        Browser
      </button>
    </ToolbarTooltip>
  );
}
