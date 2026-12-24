import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { Button } from "@/client/components/ui/button";
import { cn } from "@/client/lib/utils";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { type AnimationEvent, type ReactNode, useState } from "react";

import {
  type PageMotion,
  useHeroMorph,
  usePageMotion,
} from "./setup-page-switch";

/**
 * One page of setup, as Figma draws every one: an optional picture over a
 * serif title and a gray line under it, the page's own content, and the
 * footer at the window's foot. The body scrolls on its own when the window
 * is zoomed past what fits, and the footer stays put. Inside a
 * `SetupPageSwitch` the body slides in and out as setup moves, all but a
 * picture the page before shared, which moves itself. In a dialog
 * (`fit="dialog"`) the page leaves out the window's band and takes the
 * dialog's narrower gutters. With `scrolls="content"` the title stays put
 * and the page's content scrolls itself: the content is then a column that
 * fills what is left, and scrolls a part of it of its own.
 */
export function SetupPage({
  align = "top",
  children,
  className,
  fit = "window",
  footer,
  hero,
  scrolls = "page",
  subtitle,
  title,
}: {
  /** `top` sits under the window's band, as most frames do; `center` sits mid-window. */
  align?: "center" | "top";
  children?: ReactNode;
  className?: string;
  /** `window` fills setup's window, under its band; `dialog` sits in a dialog. */
  fit?: "dialog" | "window";
  /** A `SetupFooter`, or nothing for a page with no footer (Welcome back). */
  footer?: ReactNode;
  /** What sits over the title: an illustration, the app icon, a brand tile. */
  hero?: ReactNode;
  /** What scrolls when the page is taller than the window: all of it, or only its content. */
  scrolls?: "content" | "page";
  subtitle?: ReactNode;
  title: ReactNode;
}) {
  const motion = usePageMotion();
  // The slide in that has ended, so the body stops asking for its own layer.
  const [arrived, setArrived] = useState<PageMotion | undefined>(undefined);
  const heroMorph = useHeroMorph();
  const moves = {
    "data-page-motion": motion === arrived ? undefined : motion,
    onAnimationEnd: (event: AnimationEvent) => {
      if (event.target === event.currentTarget && motion?.startsWith("in")) {
        setArrived(motion);
      }
    },
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The slide goes on a box of its own around the scroller: on the
        scroller its animation would replace the scroll fade's, and a page
        taller than the window would lose its fade edges while it moves. */}
      <div
        className="flex min-h-0 flex-1 flex-col"
        {...(heroMorph ? {} : moves)}
      >
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            scrolls === "page"
              ? "overflow-y-auto scroll-fade-y"
              : "overflow-hidden",
            fit === "dialog" ? "px-10" : "px-17",
          )}
        >
          {/* Clear of the window's band, which lies over the page. */}
          {fit === "window" && (
            <div
              className="shrink-0"
              style={{ height: `${TOOLBAR_HEIGHT}px` }}
            />
          )}
          <div
            className={cn(
              "flex flex-1 flex-col items-center",
              scrolls === "page" ? "shrink-0" : "min-h-0",
              fit === "dialog" ? "pt-12 pb-4" : "pb-6",
              align === "center"
                ? "justify-center-safe"
                : fit === "window" && "pt-11",
              className,
            )}
          >
            {hero && <div className="mb-6 flex justify-center">{hero}</div>}
            <div
              className={
                heroMorph
                  ? "flex flex-col items-center self-stretch"
                  : "contents"
              }
              {...(heroMorph ? moves : {})}
            >
              <h1 className="max-w-235 text-center font-serif text-3xl/[38px] font-normal text-foreground">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-3 max-w-150 text-center text-base text-pretty text-muted-foreground">
                  {subtitle}
                </p>
              )}
              {children}
            </div>
          </div>
        </div>
      </div>
      {/* The footer stays put and changes while the body is out of sight:
        a page leaving shows its own until its body has gone, and a page
        arriving shows its own once its body starts in (`globals.css`). */}
      <div className="contents" data-footer-motion={motion}>
        {footer}
      </div>
    </div>
  );
}

/**
 * Setup's footer: Back at the left, and at the right Continue in one of
 * Figma's four variants. `primary` is the way on; `quiet` is Continue drawn
 * as a plain button, so it reads as a skip; `off` is Continue not yet
 * available; `none` has no Continue, only `skip` when a page offers one.
 * Back shows wherever `onBack` is given and `back` isn't false.
 */
export function SetupFooter({
  back = true,
  label = "Continue",
  next = "primary",
  onBack,
  onContinue,
  pending = false,
  skip,
  submits = false,
}: {
  back?: boolean;
  /** What Continue says. */
  label?: string;
  next?: "none" | "off" | "primary" | "quiet";
  onBack?: () => void;
  onContinue?: () => void;
  /** Continue is on its way: shown, and not pressable twice. */
  pending?: boolean;
  /** A quiet link in Continue's place, on a page whose way on is a skip ("Not now"). */
  skip?: { label: string; onClick: () => void };
  /** Continue submits the form the page is in, in place of `onContinue`. */
  submits?: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between px-8 pt-5 pb-6">
      <div className="flex min-w-50">
        {back && onBack && (
          <Button
            className="h-9 gap-2.5 px-5"
            onClick={onBack}
            type="button"
            variant="ghost-muted"
          >
            <span className="grid size-4 place-items-center">
              <CaretLeftIcon className="size-3.5" />
            </span>
            Back
          </Button>
        )}
      </div>
      <div className="flex items-center gap-6">
        {skip && (
          <Button
            className="h-9 px-5"
            onClick={skip.onClick}
            variant="ghost-muted"
          >
            {skip.label}
          </Button>
        )}
        {next !== "none" && (
          <Button
            className="h-10 px-5 text-base"
            disabled={next === "off" || pending}
            onClick={onContinue}
            type={submits ? "submit" : "button"}
            variant={next === "quiet" ? "default" : "brand"}
          >
            {label}
          </Button>
        )}
      </div>
    </div>
  );
}
