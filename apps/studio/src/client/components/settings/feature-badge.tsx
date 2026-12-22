import { openSettings } from "@/client/atoms/settings-modal";
import { isDeveloperFeature } from "@/client/components/settings/settings-index";
import { SETTINGS_TAB_ICONS } from "@/client/components/settings/settings-tab-icons";
import { DEVELOPER_MODE_BADGE_CLASS } from "@/client/components/tool-part/developer-mode-badge";
import { Badge } from "@/client/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { FEATURE_METADATA, type FeatureName } from "@/shared/features";
import { EyeIcon } from "@phosphor-icons/react/Eye";

/**
 * Beside the name of a page, a section or a row of Settings that shows only
 * while `feature` is on: named for the page its switch is on, Labs or
 * Developer, and a press goes to that switch. A row takes it in its `title`.
 */
export function FeatureBadge({ feature }: { feature: FeatureName }) {
  const isDeveloper = isDeveloperFeature(feature);
  const { labs, title } = FEATURE_METADATA[feature];
  const Icon = isDeveloper ? EyeIcon : SETTINGS_TAB_ICONS.Labs;
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <Badge
          asChild
          className={
            isDeveloper
              ? DEVELOPER_MODE_BADGE_CLASS
              : "border-foreground/20 px-1 py-0 text-[10px] text-muted-foreground uppercase hover:text-foreground"
          }
          variant="outline"
        >
          <button
            onClick={() => {
              openSettings({ setting: `feature:${feature}` });
            }}
            type="button"
          >
            <Icon className="size-2.5" />
            {isDeveloper ? "Dev mode" : "Labs"}
          </button>
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        {isDeveloper
          ? `Part of the ${title} feature flag`
          : `Part of ${labs?.title ?? title}, a feature in Labs`}
      </TooltipContent>
    </Tooltip>
  );
}
