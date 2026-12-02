import { type ViewerFile } from "@/client/atoms/viewer-file";
import { type FileOpenControl } from "@/client/hooks/use-file-open-control";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { type ComponentProps } from "react";

import { OpenTargetIcon } from "./open-target-icon";
import { OPEN_WITH_LABEL, OpenWithDropdown } from "./open-with-menu";
import { ToolbarTooltip } from "./toolbar-tooltip";
import { Button, type ButtonVariant } from "./ui/button";
import { ButtonGroup } from "./ui/button-group";

type FileRef = Pick<ViewerFile, "hostPath">;

/**
 * A file's way out of the app, as the icon of the app it opens in. Where other
 * apps open it too (macOS), the icon and a caret beside it open the Open With
 * list every menu has, as the address field's end does; elsewhere a press
 * opens it in that app. `labeled` is for a file Studio cannot show, where
 * opening it elsewhere is the point: the button names the app and opens it
 * there, and its caret lists the rest.
 */
export function OpenFileButton({
  className,
  control,
  file,
  groupClassName,
  iconClassName,
  labeled = false,
  onClick,
  size = "sm",
  variant = "default",
}: {
  className?: string;
  control: FileOpenControl;
  file: FileRef | undefined;
  /** The labeled button's group, with its caret, as a whole. */
  groupClassName?: string;
  iconClassName?: string;
  labeled?: boolean;
  onClick?: ComponentProps<typeof Button>["onClick"];
  size?: ComponentProps<typeof Button>["size"];
  variant?: ButtonVariant;
}) {
  if (!file || !control.showOpen) {
    return null;
  }

  const handleOpen: ComponentProps<typeof Button>["onClick"] = (event) => {
    onClick?.(event);
    control.open();
  };

  if (!labeled) {
    return control.showOpenWithDropdown ? (
      <OpenWithDropdown file={file} tooltip={control.openLabel}>
        <Button
          className={cn("gap-0.5", className)}
          onClick={onClick}
          size={size}
          type="button"
          variant={variant}
        >
          <OpenTargetIcon className={iconClassName} file={file} />
          <CaretDownIcon className="size-3" />
        </Button>
      </OpenWithDropdown>
    ) : (
      <ToolbarTooltip label={control.openLabel}>
        <Button
          className={className}
          onClick={handleOpen}
          size={size}
          type="button"
          variant={variant}
        >
          <OpenTargetIcon className={iconClassName} file={file} />
        </Button>
      </ToolbarTooltip>
    );
  }

  return (
    <ButtonGroup
      aria-label={control.openLabel}
      className={cn("max-w-full", groupClassName)}
    >
      <Button
        aria-label={control.openLabel}
        className={cn(
          "min-w-0 shrink",
          className,
          control.showOpenWithDropdown && "rounded-r-none",
        )}
        onClick={handleOpen}
        size={size}
        type="button"
        variant={variant}
      >
        <OpenTargetIcon className={iconClassName} file={file} />
        <span className="min-w-0 truncate">{control.openLabel}</span>
      </Button>
      {control.showOpenWithDropdown && (
        <OpenWithDropdown file={file}>
          <Button
            aria-label={OPEN_WITH_LABEL}
            // Both segments share one fill and there is no divider, so the gap
            // the eye reads before the caret is this button's leading padding
            // plus the primary button's trailing padding. Trimming the leading
            // padding offsets that, while the trailing padding stays equal to
            // the group's leading inset. An icon size keeps a caller's height
            // override from dragging in `has-[>svg]:px-*`, whose `:has()`
            // specificity would beat these paddings.
            className="w-auto rounded-lg rounded-l-none pr-2 pl-1.5"
            onClick={onClick}
            size="icon-sm"
            type="button"
            variant={variant}
          >
            <CaretDownIcon className="size-3" />
          </Button>
        </OpenWithDropdown>
      )}
    </ButtonGroup>
  );
}
