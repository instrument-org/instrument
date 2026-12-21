import { captureComponentError } from "@/client/lib/capture-exception";
import { cn } from "@/client/lib/utils";
import {
  CatchBoundary,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { type ReactNode } from "react";

import { ErrorCardShell } from "../error-card-shell";
import { ErrorDetails } from "../error-details";
import { ReportErrorButton } from "../report-error-button";
import { Button } from "../ui/button";
import { PANE_TOP_ROW, usePaneTop } from "./pane-top";

/**
 * Keeps an error in what a side of a tab group draws to that side: the
 * other side, the side's strip and the window go on working. Render throws
 * and commit throws (a ref callback, a layout effect) both land here, are
 * captured as the tab's route boundary captures them, and the side shows
 * the error with Try again, which draws it afresh. A new tab up on the side
 * (`resetKey`) draws it afresh too.
 *
 * Outside the tab's router: the screen's router is one of the things that
 * can be what broke, so the fallback uses no router hooks.
 */
export function SideErrorBoundary({
  children,
  resetKey,
}: {
  children: ReactNode;
  resetKey: string | undefined;
}) {
  return (
    <CatchBoundary
      errorComponent={SideErrorFallback}
      getResetKey={() => resetKey}
      onCatch={captureComponentError}
    >
      {children}
    </CatchBoundary>
  );
}

function SideErrorFallback({ error, reset }: ErrorComponentProps) {
  // A side of one tab has no strip: its tab's row is its top, which is gone
  // with the screen, so the row's ends stand here in its place.
  const top = usePaneTop();
  return (
    <div className="flex h-full flex-col bg-background" data-side-error="">
      {top && (
        <div
          className={cn(
            "flex h-10 shrink-0 items-center pr-1.5",
            top.lead ? "pl-0" : "pl-1.5",
            PANE_TOP_ROW,
          )}
        >
          {top.lead}
          <div className="min-w-0 flex-1" />
          {top.corner}
        </div>
      )}
      {/* `my-auto` rather than centering the column, so a card taller than
        the side scrolls from its top instead of losing it. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y p-6">
        <div className="my-auto flex justify-center">
          <ErrorCardShell
            actions={
              <div className="flex flex-wrap gap-2">
                <Button onClick={reset}>Try again</Button>
                <ReportErrorButton error={error} surface="route-error" />
              </div>
            }
            description="Something didn’t work as expected. Try again, or send a report if it keeps happening."
          >
            <ErrorDetails error={error} />
          </ErrorCardShell>
        </div>
      </div>
    </div>
  );
}
