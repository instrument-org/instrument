import { cn } from "@/client/lib/utils";
import * as React from "react";

/**
 * A field's corner follows its height: 12px at the default 36px, and at 32px
 * and 28px the 8px and 6px toolbar controls take at those heights
 * (docs/principles/fields-round-by-height.md). A field shorter than 28px is
 * `xs` with its own height class.
 */
const sizes = {
  default: "h-9 rounded-xl",
  sm: "h-8 rounded-lg",
  xs: "h-7 rounded-md",
};

function Input({
  className,
  size = "default",
  type,
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & {
  size?: keyof typeof sizes;
}) {
  return (
    <input
      className={cn(
        sizes[size],
        "w-full min-w-0 border-0 bg-linear-to-b from-white to-[#fafaf9] px-3 py-2 text-base text-ellipsis shadow-sm transition-[outline] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "dark:border dark:border-input dark:bg-input/30 dark:bg-none dark:from-transparent dark:to-transparent",
        "focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50 focus-visible:[outline-style:solid]",
        "aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      data-slot="input"
      type={type}
      {...props}
    />
  );
}

export { Input };
