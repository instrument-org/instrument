import { useAppZoomStyle } from "@/client/hooks/use-app-zoom";
import { useChromeCollisionPadding } from "@/client/hooks/use-chrome-inset";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { cn } from "@/client/lib/utils";
import * as HoverCardPrimitive from "@radix-ui/react-hover-card";
import * as React from "react";

function HoverCard({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />;
}

/** As `PopoverContent`'s, in the layout px the content is laid out in. */
const AVAILABLE_HEIGHT =
  "calc(var(--radix-hover-card-content-available-height, 100vh) / var(--content-zoom))";

function HoverCardContent({
  align = "center",
  className,
  collisionPadding,
  maxHeight,
  sideOffset = 4,
  style,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content> & {
  /** Intrinsic height the card wants, capped by the room it has (as `PopoverContent`'s). */
  maxHeight?: string;
}) {
  const container = usePortalContainer();
  const chromeCollisionPadding = useChromeCollisionPadding(collisionPadding);

  return (
    <HoverCardPrimitive.Portal
      container={container}
      data-slot="hover-card-portal"
    >
      <HoverCardPrimitive.Content
        align={align}
        className={cn(
          "z-(--layer-menu) w-64 rounded-xl bg-popover p-4 text-popover-foreground shadow-float-md outline-hidden",
          className,
        )}
        collisionPadding={chromeCollisionPadding}
        data-slot="hover-card-content"
        sideOffset={sideOffset}
        style={useAppZoomStyle(
          maxHeight
            ? { ...style, maxHeight: `min(${maxHeight}, ${AVAILABLE_HEIGHT})` }
            : style,
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  );
}

function HoverCardTrigger({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return (
    <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
  );
}

export { HoverCard, HoverCardContent, HoverCardTrigger };
