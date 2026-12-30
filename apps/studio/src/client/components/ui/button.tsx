import { cn, tv } from "@/client/lib/utils";
import { fieldSurface } from "@/client/components/ui/field-surface";
import { Slot } from "@radix-ui/react-slot";
import * as React from "react";
import { type VariantProps } from "tailwind-variants";

export const buttonVariants = tv({
  base: "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-[outline] outline-none focus-visible:border-ring focus-visible:outline-[3px] focus-visible:outline-offset-0 focus-visible:outline-ring/50 focus-visible:[outline-style:solid] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  defaultVariants: {
    size: "default",
    variant: "default",
  },
  variants: {
    size: {
      // The button of a box in a chat (`ChatBoxActions`).
      compact:
        "h-7 gap-1.5 rounded-[7px] px-2.5 text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
      default:
        "h-9 px-4 py-2 has-[>svg]:px-3 [&_svg:not([class*='size-'])]:size-4",
      icon: "size-9 rounded-md [&_svg:not([class*='size-'])]:size-4",
      "icon-sm": "size-8 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
      lg: "h-10 px-6 has-[>svg]:px-4 [&_svg:not([class*='size-'])]:size-4.5",
      sm: "h-8 gap-1.5 px-3 has-[>svg]:px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
      xs: "h-6 gap-1.5 rounded-lg px-2.5 text-xs has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3",
    },
    variant: {
      brand:
        "bg-brand-600 button-sheen text-brand-foreground shadow-xs button-press in-data-clicks-only-wake:bg-foreground/12 in-data-clicks-only-wake:text-foreground",
      default:
        // In dark mode a solid fill a step under gray-700, so nothing behind
        // it shows through, its words a touch under full strength until
        // it's hovered.
        "bg-card button-sheen text-card-foreground shadow-sm button-press dark:bg-[color-mix(in_oklab,var(--color-gray-700)_65%,var(--color-gray-800))] dark:text-foreground/85 dark:shadow-sm dark:not-disabled:hover:text-foreground",
      destructive:
        "bg-destructive button-sheen text-white button-press focus-visible:outline-destructive/20 dark:bg-error-500/70 dark:focus-visible:outline-destructive/40",
      ghost:
        // A share of the ink rather than `muted`, which is two levels off the
        // window's main card in light mode, so it shows on any surface.
        "not-disabled:hover:bg-foreground/6 not-disabled:hover:text-accent-foreground not-disabled:active:bg-foreground/9 dark:not-disabled:hover:bg-foreground/7 dark:not-disabled:active:bg-foreground/5",
      // `ghost` for the lesser of two buttons, in gray words where `ghost`
      // takes the ink of what it sits in.
      "ghost-muted":
        "text-muted-foreground not-disabled:hover:bg-foreground/6 not-disabled:hover:text-foreground not-disabled:active:bg-foreground/9 dark:not-disabled:hover:bg-foreground/7 dark:not-disabled:active:bg-foreground/5",
      "ghost-destructive":
        "text-destructive not-disabled:hover:bg-destructive/10 dark:not-disabled:hover:bg-destructive/20",
      // For the toolbar surface, where `accent` is the same gray as the
      // background and a plain ghost hover is invisible.
      "ghost-toolbar":
        "not-disabled:hover:bg-muted/60 not-disabled:hover:text-foreground",
      // A link inside a line of words: their size and line, in the ink of
      // the words around it, underlined faintly.
      "inline-link":
        "h-auto p-0 text-[length:inherit] leading-[inherit] font-medium text-foreground underline decoration-foreground/25 underline-offset-2 not-disabled:hover:decoration-foreground/50",
      "input-select": `${fieldSurface} rounded-xl text-foreground not-disabled:hover:brightness-95 dark:not-disabled:hover:bg-input/50`,
      link: "text-primary underline-offset-4 not-disabled:hover:underline",
      outline:
        "border border-black/5 text-muted-foreground not-disabled:hover:bg-foreground/4 not-disabled:hover:text-foreground not-disabled:active:bg-foreground/7 dark:border-white/10 dark:not-disabled:hover:bg-foreground/6 dark:not-disabled:active:bg-foreground/4",
      // `outline` for a button that floats over a scroll area: an opaque fill
      // and an opaque hover, so content passing beneath can't show through it.
      "outline-opaque":
        "border border-black/5 bg-background button-veil text-muted-foreground button-press not-disabled:hover:text-foreground dark:border-white/10",
      // In dark mode its ring is its one edge, inside its box as an outline
      // button's border is, so the two stand the same height side by side.
      secondary:
        "bg-secondary button-sheen text-secondary-foreground shadow-xs button-press dark:bg-white/9 dark:text-foreground/75 dark:shadow-none dark:inset-ring dark:inset-ring-white/8 dark:not-disabled:hover:text-foreground",
    },
  },
});

export type ButtonVariant = VariantProps<typeof buttonVariants>["variant"];

export function Button({
  asChild = false,
  className,
  size = "default",
  variant = "default",
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      className={cn(buttonVariants({ className, size, variant }))}
      data-size={size}
      data-slot="button"
      data-variant={variant}
      {...props}
    />
  );
}
