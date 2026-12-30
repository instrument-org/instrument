"use client";

import { DrawnCheckIcon } from "@/client/components/icons/two-state-icons";
import { cn } from "@/client/lib/utils";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as React from "react";

/** `checked="indeterminate"` draws a dash, for a box standing over others of which only some are checked. */
function Checkbox({
  checked: givenChecked,
  className,
  defaultChecked = false,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  const [ownChecked, setOwnChecked] = React.useState(defaultChecked);
  const checked = givenChecked ?? ownChecked;
  return (
    <CheckboxPrimitive.Root
      checked={checked}
      className={cn(
        "peer size-4 shrink-0 rounded-[4px] border border-input shadow-xs transition-[box-shadow,outline] outline-none focus-visible:border-ring focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50 focus-visible:[outline-style:solid] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-brand-500 data-[state=checked]:bg-brand-500 data-[state=checked]:text-brand-foreground data-[state=indeterminate]:border-brand-500 data-[state=indeterminate]:bg-brand-500 data-[state=indeterminate]:text-brand-foreground dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:data-[state=checked]:bg-brand-500 dark:data-[state=indeterminate]:bg-brand-500",
        className,
      )}
      data-slot="checkbox"
      onCheckedChange={(next) => {
        setOwnChecked(next);
        onCheckedChange?.(next);
      }}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className="grid place-content-center text-current transition-none"
        data-slot="checkbox-indicator"
        // Kept while unchecked, so checking has a check to draw.
        forceMount
      >
        <DrawnCheckIcon
          className="size-3.5"
          isDash={checked === "indeterminate"}
          isShown={checked !== false}
        />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
