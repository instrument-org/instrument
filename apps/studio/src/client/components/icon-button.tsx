import { type Icon } from "@phosphor-icons/react";
import { type ComponentProps, isValidElement, type ReactElement } from "react";

import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function IconButton({
  className = "h-6 w-6 p-0",
  icon: Icon,
  size = "sm",
  tooltip,
  variant = "ghost",
  ...buttonProps
}: ComponentProps<typeof Button> & {
  /** A glyph drawn at 14px, or an icon that sizes itself. */
  icon: Icon | ReactElement;
  tooltip: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          className={className}
          size={size}
          variant={variant}
          {...buttonProps}
        >
          {isValidElement(Icon) ? Icon : <Icon className="size-3.5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{tooltip}</p>
      </TooltipContent>
    </Tooltip>
  );
}
