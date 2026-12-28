import { type SettingsRequest } from "@/client/atoms/settings-modal";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";

/**
 * A right-click on its one child, offering the settings behind what the child
 * shows. Hands the child whatever a trigger around it (a tooltip's) passes.
 */
export function SettingsContextMenu({
  label,
  request,
  ...trigger
}: Omit<React.ComponentProps<typeof ContextMenuTrigger>, "asChild"> & {
  label: string;
  request: SettingsRequest;
}) {
  const openSettings = useOpenSettings();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild {...trigger} />
      <ContextMenuContent>
        <ContextMenuItem
          onSelect={() => {
            openSettings(request);
          }}
        >
          <GearSixIcon />
          {label}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
