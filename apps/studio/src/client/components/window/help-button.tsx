import { openBuiltInPage } from "@/client/atoms/page-requests";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { useHelpDot } from "@/client/hooks/use-sidebar-alert";
import { cn } from "@/client/lib/utils";
import { SCREENS } from "@/shared/instrument-screens";
import { QuestionIcon } from "@phosphor-icons/react/Question";

import { SIDEBAR_ICON_BUTTON } from "./sidebar-popover";

/**
 * Help at the sidebar's foot: opens Help, in a tab group of its own or at
 * the tab already showing it; a modified click, a right click or a drag
 * takes it as a link to Help (`useScreenLink`). Its dot says something waits there: red for
 * something to act on (a crash to report, a critical notice), the brand's
 * for something new (a notice not yet seen, an update ready).
 */
export function HelpButton() {
  const dot = useHelpDot();
  const link = useScreenLink(SCREENS.help.href, {
    open: () => {
      openBuiltInPage(SCREENS.help.href);
    },
    title: SCREENS.help.title,
  });
  return (
    <ToolbarTooltip label="Help">
      <button
        aria-label={dot ? "Help, something new" : "Help"}
        className={cn("relative", SIDEBAR_ICON_BUTTON)}
        {...link}
        type="button"
      >
        <QuestionIcon className="size-4" />
        {dot && (
          <span
            className={cn(
              "absolute top-1 right-1 size-2 rounded-full ring-2 ring-ground",
              dot === "problem" ? "bg-destructive" : "bg-brand-600",
            )}
          />
        )}
      </button>
    </ToolbarTooltip>
  );
}
