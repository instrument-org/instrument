import { type ChordAnswer } from "@/client/atoms/tab-navigation-block";
import { LeadGroundContext } from "@/client/components/lead-ground";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { buttonVariants } from "@/client/components/ui/button";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import { handleContentExitAnimation } from "@/client/components/ui/dialog-exit";
import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { rememberFocus, returnFocus } from "@/client/components/ui/layer-focus";
import {
  DEFAULT_ANSWER,
  pressDefaultOnReturn,
} from "@/client/components/ui/press-default";
import {
  DialogWindowContext,
  useDialogWindowHold,
  useDialogWindowState,
} from "@/client/components/ui/dialog-window-hold";
import { dialogMaxSize } from "@/client/lib/window-max-size";
import { useCoversGuests } from "@/client/hooks/use-covers-guests";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { cn } from "@/client/lib/utils";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import * as React from "react";
import { type VariantProps } from "tailwind-variants";

function AlertDialog(
  props: React.ComponentProps<typeof AlertDialogPrimitive.Root>,
) {
  const state = useDialogWindowState({
    defaultOpen: props.defaultOpen,
    open: props.open,
    onOpenChange: (open) => props.onOpenChange?.(open),
  });
  return (
    <DialogWindowContext value={state}>
      <AlertDialogPrimitive.Root
        data-slot="alert-dialog"
        {...props}
        open={state.open}
        onOpenChange={state.onOpenChange}
      />
    </DialogWindowContext>
  );
}

/**
 * A dialog's answer. Every one but an outline one is the dialog's default,
 * as a desktop dialog's filled button is: Return presses it wherever the
 * keyboard is, and it shows ↩, or `keys` where the dialog gives it another.
 */
function AlertDialogAction({
  children,
  className,
  isDefault: isDefaultAsked,
  keys,
  size = "default",
  variant = "default",
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action> &
  VariantProps<typeof buttonVariants> & {
    /** Whether Return presses it wherever the keyboard is: any filled one does. */
    isDefault?: boolean;
    /** The keys shown beside the words, where they are not Return's. */
    keys?: ShortcutAccelerator;
  }) {
  const isDefault = isDefaultAsked ?? variant !== "outline";
  return (
    <AlertDialogPrimitive.Action
      className={cn(buttonVariants({ size, variant }), className)}
      {...(isDefault && DEFAULT_ANSWER)}
      data-size={size}
      data-slot="alert-dialog-action"
      data-variant={variant}
      {...props}
    >
      {children}
      {isDefault && (
        <span aria-hidden className="contents">
          <ShortcutKeys accelerator={keys ?? "Enter"} />
        </span>
      )}
    </AlertDialogPrimitive.Action>
  );
}

function AlertDialogCancel({
  children,
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <AlertDialogPrimitive.Cancel
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    >
      {children}
      <span aria-hidden className="contents">
        <ShortcutKeys accelerator="Escape" />
      </span>
    </AlertDialogPrimitive.Cancel>
  );
}

function AlertDialogContent({
  className,
  maxHeight,
  maxWidth = "32rem",
  onAnimationEnd,
  onCloseAutoFocus,
  answer,
  onExitComplete,
  onEscapeKeyDown,
  onKeyDown,
  onOpenAutoFocus,
  ref,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
  /** What a close chord does while the dialog is up, where it does more than dismiss it. */
  answer?: ChordAnswer;
  /** Intrinsic height the dialog wants, capped by the window. Omit for as tall as fits. */
  maxHeight?: string;
  /** Intrinsic width the dialog wants, capped by the window. */
  maxWidth?: string;
  // Fires once the `data-[state=closed]:animate-out` exit animation actually
  // finishes on this element (not a bubbled animation from a child), so
  // callers can defer clearing their content until the close animation has
  // had time to play instead of guessing its duration.
  onExitComplete?: () => void;
}) {
  useDialogWindowHold(onEscapeKeyDown, answer);
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Content
        className={cn(
          dialogSurface,
          "fixed top-[50%] left-[50%] z-(--layer-menu) grid w-full translate-[-50%] grid-cols-1 gap-4 overflow-y-auto rounded-3xl p-6 duration-200 outline-none scroll-fade-none has-data-[slot=alert-dialog-body]:flex has-data-[slot=alert-dialog-body]:flex-col data-[state=closed]:pointer-events-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className,
        )}
        data-slot="alert-dialog-content"
        onCloseAutoFocus={(event) => {
          returnFocus(event, onCloseAutoFocus);
        }}
        onEscapeKeyDown={onEscapeKeyDown}
        // The keyboard starts on the dialog itself, with no button ringed,
        // as a desktop dialog opens: Return and Esc answer it, and Tab
        // reaches the buttons.
        onOpenAutoFocus={
          onOpenAutoFocus ??
          ((event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus({ preventScroll: true });
            }
          })
        }
        onKeyDown={(event) => {
          onKeyDown?.(event);
          pressDefaultOnReturn(event);
        }}
        onAnimationEnd={handleContentExitAnimation(
          onAnimationEnd,
          onExitComplete,
        )}
        ref={(element) => rememberFocus(element, ref)}
        style={{
          ...style,
          maxHeight: dialogMaxSize("height", maxHeight),
          maxWidth: dialogMaxSize("width", maxWidth),
        }}
        {...props}
      />
    </AlertDialogPortal>
  );
}

/**
 * The part of an alert dialog that scrolls once the dialog reaches its
 * height, so its header and footer stay in view; `DialogBody` explains the
 * layout.
 */
function AlertDialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "-mx-6 -my-1 min-h-0 overflow-y-auto scroll-fade-y px-6 py-1",
        className,
      )}
      data-slot="alert-dialog-body"
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      className={cn("text-sm text-muted-foreground", className)}
      data-slot="alert-dialog-description"
      {...props}
    />
  );
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      data-slot="alert-dialog-footer"
      {...props}
    />
  );
}

/**
 * The dialog's words, with `lead` beside them where the dialog asks about one
 * thing: its picture from `toast-leads.tsx` or `toast-brand-leads.tsx`. The
 * picture is for the eye alone, since the words name the thing, and its box
 * is there from the start, so one that is slow or missing moves nothing.
 */
function AlertDialogHeader({
  children,
  className,
  lead,
  ...props
}: React.ComponentProps<"div"> & { lead?: React.ReactNode }) {
  if (lead === undefined) {
    return (
      <div
        className={cn(
          "flex min-w-0 flex-col gap-1 text-center sm:text-left",
          className,
        )}
        data-slot="alert-dialog-header"
        {...props}
      >
        {children}
      </div>
    );
  }
  return (
    <div
      className={cn("group/header flex min-w-0 gap-4", className)}
      data-slot="alert-dialog-header"
      {...props}
    >
      <span
        aria-hidden
        // Level with a title alone, and with the middle of a title over one line.
        className="grid size-12 shrink-0 place-items-center group-has-data-[slot=alert-dialog-description]/header:mt-0.5"
        data-slot="alert-dialog-lead"
      >
        <LeadGroundContext value="dialog">{lead}</LeadGroundContext>
      </span>
      <div className="flex min-h-12 min-w-0 flex-1 flex-col justify-center gap-1 wrap-anywhere">
        {children}
      </div>
    </div>
  );
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  useCoversGuests(className);

  return (
    <AlertDialogPrimitive.Overlay
      className={cn(
        "fixed inset-0 z-(--layer-menu) bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className,
      )}
      data-slot="alert-dialog-overlay"
      {...props}
    />
  );
}

function AlertDialogPortal({
  container,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  const portalContainer = usePortalContainer(container);

  return (
    <AlertDialogPrimitive.Portal
      container={portalContainer}
      data-slot="alert-dialog-portal"
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      className={cn("text-lg font-medium", className)}
      data-slot="alert-dialog-title"
      {...props}
    />
  );
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  );
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
};
