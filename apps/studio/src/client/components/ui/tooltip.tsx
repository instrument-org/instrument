"use client";

import { useAppZoomStyle, zoomMaxSize } from "@/client/hooks/use-app-zoom";
import { useChromeCollisionPadding } from "@/client/hooks/use-chrome-inset";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { showsFocusRing } from "@/client/lib/focus-ring";
import { cn } from "@/client/lib/utils";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import * as React from "react";

/**
 * Whether the tooltip's content takes the pointer. A hoverable tooltip does,
 * to stay open while the pointer is on it; one that is not lets the pointer
 * through to whatever it covers, so a row revealed by hover stays hovered
 * under the tooltip of one of its controls, and a pointer moving toward the
 * line above reaches it rather than the tooltip opened over it. Tooltips are
 * not hoverable unless a caller passes `disableHoverableContent={false}`.
 */
const HoverableContext = React.createContext(false);

function Tooltip({
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return (
    <HoverableContext value={!disableHoverableContent}>
      <TooltipPrimitive.Root
        data-slot="tooltip"
        disableHoverableContent={disableHoverableContent}
        {...props}
      />
    </HoverableContext>
  );
}

function TooltipContent({
  children,
  className,
  collisionPadding,
  maxWidth = "20rem",
  sideOffset = 6,
  style,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  /** Intrinsic width the tooltip wants, capped by the window. */
  maxWidth?: string;
}) {
  const container = usePortalContainer();
  const isHoverable = React.use(HoverableContext);
  const chromeCollisionPadding = useChromeCollisionPadding(collisionPadding);

  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Content
        // Wrapping stays plain rather than balanced: `w-fit` resolves to the
        // max-width cap before lines are balanced, so a tooltip that wraps at
        // all keeps the full width with half of it left empty. Its wrapper
        // takes no pointer (globals.css), and the content takes it only while
        // a hoverable tooltip is open: one on its way out, or one that is not
        // hoverable, leaves the pointer on what is under it.
        className={cn(
          isHoverable &&
            "pointer-events-auto data-[state=closed]:pointer-events-none",
          "z-(--layer-menu) w-fit rounded-md bg-popover px-3 py-1.5 text-xs text-pretty text-popover-foreground shadow-float-md",
          className,
        )}
        collisionPadding={chromeCollisionPadding}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        style={useAppZoomStyle({
          ...style,
          maxWidth: zoomMaxSize("width", maxWidth),
        })}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

function TooltipProvider({
  delayDuration,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event);
        // Radix opens on focus, and a menu or dialog hands focus back to
        // whatever opened it when it closes: the tooltip returns over a choice
        // the user has just finished making, uninvited. A visible focus is the
        // arrival that did ask for it, since reading a control is all a
        // keyboard user can do before acting on it. Preventing the default is
        // how Radix's composed handler is told to stay out of this one.
        if (!showsFocusRing(event.currentTarget)) {
          event.preventDefault();
        }
      }}
      {...props}
    />
  );
}

const TooltipRoot = TooltipPrimitive.Root;

export {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
};
