import { useRef, useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * Names a composer chip on hover while its name is dropped (`useDropToFit`).
 * `trigger` wraps the chip in the trigger of the menu it opens, which goes
 * outside the tooltip's so the chip's `data-state` is the menu's.
 */
export function FoldedNameTooltip({
  children,
  name,
  trigger,
}: {
  children: React.ReactElement;
  name: string;
  trigger: (chip: React.ReactElement) => React.ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  return (
    <Tooltip
      onOpenChange={(next) => {
        setOpen(next && Boolean(chip.current?.querySelector("[data-dropped]")));
      }}
      open={isOpen}
    >
      {trigger(
        <TooltipTrigger asChild ref={chip}>
          {children}
        </TooltipTrigger>,
      )}
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}
