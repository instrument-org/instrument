import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { type CSSProperties, useEffect } from "react";
import { Toaster as Sonner, type ToasterProps, useSonner } from "sonner";

import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { setToastDeveloperMode, toast } from "@/client/lib/toast";

import { useTheme } from "../theme-provider";
import { buttonVariants } from "./button";
import { Spinner } from "./spinner";

// Notices toast from a second Toaster in the same corner
// (`window/window-frame.tsx`); Help lists them.
export const NOTICE_TOASTER = "notices";

// A toast card's width, and the stack's, in layout px; the window narrows it
// when the card it stands in is narrower (`window/window-frame.tsx`).
export const TOAST_WIDTH = 380;

// Toasts stand at the window's bottom center (`window/window-frame.tsx`), one
// at a time: a new one takes the place of the last. One that stays until its
// work is done (a loading toast) waits hidden behind it and comes back when
// it goes. Their surface is the theme's inverse, smoked dark glass in light
// mode and frosted light in dark mode, so a toast reads apart from whatever
// page or chat it covers (`.toast-hud` in `styles/globals.css`).
// A toast with only a title is a row as wide as its words; one with a
// description or a button is a card at the stack's full width, the close in
// its top right corner and its buttons on a row under the words, starting
// where the words start, so a long title wraps beside nothing. Sonner
// keeps the stacking and swiping; `unstyled` hands every surface to these
// classes. How long each one stays is decided in `client/lib/toast.tsx`.
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme();
  const isDeveloperMode = useDeveloperMode();
  useEffect(() => {
    setToastDeveloperMode(isDeveloperMode);
  }, [isDeveloperMode]);
  // Newest first. Notices keep their own toaster and stack as they do.
  const { toasts } = useSonner();
  useEffect(() => {
    if (props.id !== undefined) {
      return;
    }
    for (const older of toasts
      .filter((shown) => shown.toasterId === undefined)
      .slice(1)) {
      if (older.type !== "loading" && older.duration !== Infinity) {
        toast.dismiss(older.id);
      }
    }
  }, [props.id, toasts]);

  return (
    <Sonner
      className="toaster group"
      closeButton
      gap={8}
      icons={{
        close: <XIcon className="size-3" />,
        error: (
          <WarningCircleIcon
            className="size-5 text-(--toast-error)"
            weight="fill"
          />
        ),
        info: (
          <InfoIcon className="size-5 text-(--toast-muted)" weight="fill" />
        ),
        loading: <Spinner delay={0} />,
        success: (
          <CheckCircleIcon
            className="size-5 text-(--toast-success)"
            weight="fill"
          />
        ),
        warning: (
          <WarningIcon className="size-5 text-(--toast-muted)" weight="fill" />
        ),
      }}
      mobileOffset={{ bottom: 20 }}
      offset={{ bottom: 20 }}
      position="bottom-center"
      // React's style type has no custom properties; Sonner sizes its stack
      // and every card in it from this one.
      style={{ "--width": `${TOAST_WIDTH}px` } as CSSProperties}
      theme={theme}
      visibleToasts={1}
      // A modal dialog sets `body { pointer-events: none }`; without this a toast
      // shown over one isn't clickable and the click falls through to the
      // overlay, dismissing the dialog. Keep toasts interactive.
      toastOptions={{
        classNames: {
          // The action is a Button at its xs size on a tint of the toast's
          // own color and the cancel a ghost one after it. A card lays out on a grid (icon, words,
          // close; then action and cancel under the words), placed by the
          // classes that start `in-[…]`.
          actionButton: buttonVariants({
            className:
              "bg-(--toast-fill) text-(--toast-fg) hover:bg-(--toast-fill-hover) hover:text-(--toast-fg) in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-2.5 in-[[data-sonner-toast]:has([data-description],[data-button])]:mr-1.5",
            size: "xs",
            variant: "ghost",
          }),
          cancelButton: buttonVariants({
            className:
              "text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg) in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-2.5",
            size: "xs",
            variant: "ghost",
          }),
          closeButton:
            "order-last grid size-6 shrink-0 place-items-center rounded-md text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg) in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-5 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:-mt-0.5 in-[[data-sonner-toast]:has([data-description],[data-button])]:ml-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:self-start",
          content:
            "min-w-0 flex-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-end-5 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1",
          description:
            "mt-1 line-clamp-3 text-[13px] leading-5 text-(--toast-muted) select-text",
          // Sonner's own stylesheet centers the loading spinner absolutely, so
          // the slot is its box, kept a glyph wide while the spinner is alone.
          icon: "relative flex min-h-5 min-w-5 shrink-0 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-0 in-[[data-sonner-toast]:has([data-description],[data-button])]:mr-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:self-start",
          title: "leading-5 font-medium text-(--toast-fg) select-text",
          toast:
            "toast-hud inset-x-0 mx-auto flex w-fit max-w-(--width) items-center gap-3 py-2 pr-2 pl-4 text-[13px] has-[[data-description],[data-button]]:grid has-[[data-description],[data-button]]:w-(--width) has-[[data-description],[data-button]]:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto] has-[[data-description],[data-button]]:items-start has-[[data-description],[data-button]]:gap-0 has-[[data-description],[data-button]]:py-3.5 has-[[data-description],[data-button]]:pr-3 has-[[data-description],[data-button]]:pl-4",
        },
        style: { pointerEvents: "auto" },
        unstyled: true,
      }}
      {...props}
    />
  );
};

export { Toaster };
