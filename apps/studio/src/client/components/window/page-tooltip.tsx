import { OutsideHintTooltip } from "@/client/components/outside-hint";
import { type TooltipTrigger } from "@/client/components/ui/tooltip";
import { type OutsideApp } from "@/client/hooks/use-open-target";
import type { ComponentProps, ReactElement } from "react";
import { withoutWww } from "@instrument-org/shared";

/**
 * A web page's row or tile with the page on hover: its whole title, which
 * the row may have cut short, and under it where the page is, as a person
 * reads an address. Props the trigger is handed (a context menu's, say)
 * reach the row. It closes as the pointer leaves the row, since a pointer
 * gone into a page's guest sends the window no pointermove to end a
 * hoverable tooltip's grace on.
 */
export function PageTooltip({
  children,
  outsideApp,
  title,
  url,
  ...props
}: Omit<ComponentProps<typeof TooltipTrigger>, "title"> & {
  children: ReactElement;
  /** Where an Option-click on the row opens the page, which the tooltip says while Option is held. */
  outsideApp?: OutsideApp | undefined;
  title: string | undefined;
  url: string;
}) {
  const address = readableAddress(url);
  return (
    <OutsideHintTooltip
      app={outsideApp}
      collisionPadding={10}
      content={
        <>
          {title ? (
            <span className="block font-medium wrap-break-word">{title}</span>
          ) : null}
          <span
            className={
              title
                ? "block break-all text-popover-foreground/60"
                : "block break-all"
            }
          >
            {address}
          </span>
        </>
      }
      maxWidth="22rem"
      triggerProps={props}
    >
      {children}
    </OutsideHintTooltip>
  );
}

/**
 * An address the way a person reads it: the host and the path, decoded, with
 * no scheme, no trailing slash, and no query, which is the part only the site
 * reads.
 */
export function readableAddress(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const parsed = new URL(url);
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  const address = `${withoutWww(parsed.host)}${path}`.replace(/\/$/, "");
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}
