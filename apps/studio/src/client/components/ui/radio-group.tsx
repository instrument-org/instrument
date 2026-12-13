"use client";

import { cn } from "@/client/lib/utils";
import { CircleIcon } from "@phosphor-icons/react/Circle";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import * as React from "react";

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      className={cn("grid gap-3", className)}
      data-slot="radio-group"
      {...props}
    />
  );
}

function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      className={cn(
        // Picked, its ring and dot are the brand teal a checked box and an
        // on switch fill with. No shadow in dark, where its ring would
        // double the border.
        "grid aspect-square size-4 shrink-0 place-items-center rounded-full border border-input text-brand-500 shadow-xs transition-[outline] outline-none focus-visible:border-ring focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50 focus-visible:[outline-style:solid] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-[1.5px] data-[state=checked]:border-brand-500 dark:bg-input/30 dark:shadow-none dark:aria-invalid:ring-destructive/40",
        className,
      )}
      data-slot="radio-group-item"
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        // Centered by the grids rather than by a transform, which the dot's
        // growing in would replace.
        className="grid place-items-center"
        data-slot="radio-group-indicator"
      >
        <CircleIcon
          className="size-2.5 animate-in fill-brand-500 duration-150 zoom-in-50"
          weight="fill"
        />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
}

export { RadioGroup, RadioGroupItem };
