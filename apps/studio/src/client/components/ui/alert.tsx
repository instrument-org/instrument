import { WarningIcon } from "@phosphor-icons/react/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { cn } from "@/client/lib/utils";
import * as React from "react";
import { tv, type VariantProps } from "tailwind-variants";

// Drawn as a toast is (`ui/toaster.tsx`): the icon, filled, is all that takes
// the variant's color, beside a title in the text color and a gray line
// under it. A destructive or warning alert draws its own icon; `icon` puts
// another in its place, or gives a default alert one.
const alertVariants = tv({
  base: "relative grid w-full grid-cols-[0_1fr] items-start rounded-[10px] border bg-card px-4 py-3.5 text-[13px] leading-5 text-card-foreground has-[>svg]:grid-cols-[calc(var(--spacing)*5)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-5 [&>svg]:text-muted-foreground",
  defaultVariants: {
    variant: "default",
  },
  variants: {
    variant: {
      default: "",
      destructive: "[&>svg]:text-destructive",
      warning: "[&>svg]:text-warning-700 dark:[&>svg]:text-warning-300",
      // A note over a card or in one, filled rather than outlined, its icon
      // 16px on the first line of its words: grey for something to know,
      // `warning-note` amber for something broken.
      note: "rounded-xl border-0 bg-foreground/4 py-3 leading-[18px] text-muted-foreground has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] [&>svg]:mt-px [&>svg]:size-4",
      "warning-note":
        "rounded-xl border-warning-300/60 bg-warning-50 py-3 leading-[18px] text-foreground has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] dark:border-warning-500/30 dark:bg-warning-500/10 [&>svg]:mt-px [&>svg]:size-4 [&>svg]:text-warning-700 dark:[&>svg]:text-warning-300",
    },
  },
});

// Notes take the icon their words call for, as a child.
const VARIANT_ICONS = {
  default: undefined,
  destructive: <WarningCircleIcon weight="fill" />,
  note: undefined,
  warning: <WarningIcon weight="fill" />,
  "warning-note": undefined,
} satisfies Record<
  keyof typeof alertVariants.variants.variant,
  React.ReactNode
>;

function Alert({
  children,
  className,
  icon,
  variant,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof alertVariants> & { icon?: React.ReactNode }) {
  return (
    <div
      className={cn(alertVariants({ variant }), className)}
      data-slot="alert"
      role="alert"
      {...props}
    >
      {icon ?? VARIANT_ICONS[variant ?? "default"]}
      {children}
    </div>
  );
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "col-start-2 grid justify-items-start gap-1 text-muted-foreground [[data-slot=alert-title]+&]:mt-1",
        className,
      )}
      data-slot="alert-description"
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "col-start-2 line-clamp-1 min-h-5 font-medium text-foreground",
        className,
      )}
      data-slot="alert-title"
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle };
