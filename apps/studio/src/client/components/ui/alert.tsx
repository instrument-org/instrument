import { cn } from "@/client/lib/utils";
import * as React from "react";
import { tv, type VariantProps } from "tailwind-variants";

// Drawn as a toast is (`ui/sonner.tsx`): the icon, filled, is all that takes
// the variant's color, beside a title in the text color and a gray line
// under it.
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
    },
  },
});

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      className={cn(alertVariants({ variant }), className)}
      data-slot="alert"
      role="alert"
      {...props}
    />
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
