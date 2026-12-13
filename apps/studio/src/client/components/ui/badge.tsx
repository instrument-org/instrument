import { cn } from "@/client/lib/utils";
import { Slot } from "@radix-ui/react-slot";
import * as React from "react";
import { tv, type VariantProps } from "tailwind-variants";

const badgeVariants = tv({
  base: "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[outline] outline-none focus-visible:border-ring focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50 focus-visible:[outline-style:solid] aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  defaultVariants: {
    variant: "secondary",
  },
  variants: {
    variant: {
      // A pale teal fill lit along its top edge, its word in dark teal, and
      // in dark mode a muted teal fill under light words.
      brand:
        "border-transparent bg-linear-to-b from-brand-500/9 to-brand-500/18 text-brand-700 shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_0_0_0.5px_color-mix(in_srgb,var(--color-brand-500)_28%,transparent),0_0.5px_1px_color-mix(in_srgb,var(--color-brand-700)_12%,transparent)] dark:from-brand-500/40 dark:to-brand-500/30 dark:text-brand-100 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),inset_0_0_0_0.5px_color-mix(in_srgb,var(--color-brand-300)_40%,transparent)]",
      destructive:
        "border-transparent bg-error-500 text-white focus-visible:outline-error-500/20 dark:bg-error-500/60 dark:focus-visible:outline-error-500/40 [a&]:hover:bg-error-500/90",
      outline:
        "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
      secondary:
        "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
    },
  },
});

function Badge({
  asChild = false,
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      className={cn(badgeVariants({ variant }), className)}
      data-slot="badge"
      {...props}
    />
  );
}

export { Badge, badgeVariants };
