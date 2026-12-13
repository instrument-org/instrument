import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { type CSSProperties, useEffect } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { setToastDeveloperMode } from "@/client/lib/toast";

import { useTheme } from "../theme-provider";
import { buttonVariants } from "./button";
import { Spinner } from "./spinner";

// Notices toast from a second Toaster in the same corner
// (`window/window-frame.tsx`); Help lists them.
export const NOTICE_TOASTER = "notices";

// A toast card's width, and the stack's, in layout px; the window narrows it
// when the card it stands in is narrower (`window/window-frame.tsx`).
export const TOAST_WIDTH = 380;

// Toasts sit low in the card's bottom-left corner, where the pointer rarely
// is (`window/window-frame.tsx`).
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

  return (
    <Sonner
      className="toaster group"
      closeButton
      gap={8}
      icons={{
        close: <XIcon className="size-3" />,
        error: (
          <WarningCircleIcon
            className="size-5 text-destructive"
            weight="fill"
          />
        ),
        info: (
          <InfoIcon className="size-5 text-muted-foreground" weight="fill" />
        ),
        loading: <Spinner delay={0} />,
        success: (
          <CheckCircleIcon
            className="size-5 text-success-700 dark:text-success-300"
            weight="fill"
          />
        ),
        warning: (
          <WarningIcon className="size-5 text-muted-foreground" weight="fill" />
        ),
      }}
      mobileOffset={{ bottom: 12, left: 12 }}
      offset={{ bottom: 12, left: 12 }}
      position="bottom-left"
      // React's style type has no custom properties; Sonner sizes its stack
      // and every card in it from this one.
      style={{ "--width": `${TOAST_WIDTH}px` } as CSSProperties}
      theme={theme}
      // A modal dialog sets `body { pointer-events: none }`; without this a toast
      // shown over one isn't clickable and the click falls through to the
      // overlay, dismissing the dialog. Keep toasts interactive.
      toastOptions={{
        classNames: {
          // The action is the secondary Button at its xs size and the cancel
          // the muted ghost one after it. A card lays out on a grid (icon, words,
          // close; then action and cancel under the words), placed by the
          // classes that start `in-[…]`.
          actionButton: buttonVariants({
            className:
              "in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-2.5 in-[[data-sonner-toast]:has([data-description],[data-button])]:mr-1.5",
            size: "xs",
            variant: "secondary",
          }),
          cancelButton: buttonVariants({
            className:
              "in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-2.5",
            size: "xs",
            variant: "ghost-muted",
          }),
          closeButton:
            "order-last grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-5 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:-mt-0.5 in-[[data-sonner-toast]:has([data-description],[data-button])]:ml-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:self-start",
          content:
            "min-w-0 flex-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-end-5 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1",
          description:
            "mt-1 line-clamp-3 text-[13px] leading-5 text-muted-foreground select-text",
          // Sonner's own stylesheet centers the loading spinner absolutely, so
          // the slot is its box, kept a glyph wide while the spinner is alone.
          icon: "relative flex min-h-5 min-w-5 shrink-0 in-[[data-sonner-toast]:has([data-description],[data-button])]:col-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-sonner-toast]:has([data-description],[data-button])]:mt-0 in-[[data-sonner-toast]:has([data-description],[data-button])]:mr-3 in-[[data-sonner-toast]:has([data-description],[data-button])]:self-start",
          title: "leading-5 font-medium text-foreground select-text",
          toast:
            "flex w-fit max-w-(--width) items-center gap-3 rounded-[10px] bg-popover py-2 pr-2 pl-4 text-[13px] text-popover-foreground shadow-float-md has-[[data-description],[data-button]]:grid has-[[data-description],[data-button]]:w-(--width) has-[[data-description],[data-button]]:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto] has-[[data-description],[data-button]]:items-start has-[[data-description],[data-button]]:gap-0 has-[[data-description],[data-button]]:py-3.5 has-[[data-description],[data-button]]:pr-3 has-[[data-description],[data-button]]:pl-4 data-[expanded=false]:data-[front=false]:*:opacity-0",
        },
        style: { pointerEvents: "auto" },
        unstyled: true,
      }}
      {...props}
    />
  );
};

export { Toaster };
