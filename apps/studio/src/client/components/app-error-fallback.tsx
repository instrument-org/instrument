import { ChromeInsetProvider } from "@/client/hooks/use-chrome-inset";
import { ICON_CONTEXT_VALUE } from "@/client/lib/icon-context";
import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";

import { ErrorCardShell } from "./error-card-shell";
import { ErrorDetails } from "./error-details";
import { ReportErrorButton } from "./report-error-button";
import { Button } from "./ui/button";

/**
 * Top-level fallback for the app window's `CatchBoundary`. Rendered when the
 * window shell or providers crash outside any router, so it must not use router
 * hooks (there is no navigation to recover to). The only reliable recovery for a
 * shell crash is a full reload of the web contents, so the `reset` the boundary
 * passes is intentionally ignored.
 *
 * It takes the whole window, so it keeps the band the window's bar normally
 * draws: a drag region under the system's window buttons. Without it a
 * frameless window cannot be moved until it reloads. The boundary sits
 * inside the window's query client, theme and tooltip providers but outside the
 * box that fills the window and its icon context, so this brings its own.
 */
export function AppErrorFallback({ error }: { error: unknown }) {
  return (
    <IconContext.Provider value={ICON_CONTEXT_VALUE}>
      <div className="relative h-screen w-screen overflow-hidden">
        <ChromeInsetProvider top={TOOLBAR_HEIGHT}>
          <div className="flex h-full flex-col">
            <div
              className="shrink-0 [-webkit-app-region:drag]"
              style={{ height: `${TOOLBAR_HEIGHT}px` }}
            />
            {/* `my-auto` rather than centering the column, so a card taller
              than the window scrolls from its top instead of losing it. */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y p-6">
              <div className="my-auto flex justify-center">
                <AppErrorCard error={error} />
              </div>
            </div>
          </div>
        </ChromeInsetProvider>
      </div>
    </IconContext.Provider>
  );
}

/**
 * The card {@link AppErrorFallback} centers in the window, on its own so a
 * screen can show it without the window's band around it.
 */
export function AppErrorCard({
  error,
  sample = false,
}: {
  error: unknown;
  sample?: boolean;
}) {
  return (
    <ErrorCardShell
      actions={
        <div className="flex gap-x-2">
          <ReportErrorButton
            error={error}
            sample={sample}
            surface="window-error"
          />
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload
          </Button>
        </div>
      }
      description="The app hit an unexpected error. Reload to recover, or send a report if it keeps happening."
    >
      <ErrorDetails error={error} />
    </ErrorCardShell>
  );
}
