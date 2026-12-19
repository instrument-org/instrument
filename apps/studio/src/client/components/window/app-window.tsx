import { openBuiltInPage } from "@/client/atoms/page-requests";
import { AppErrorFallback } from "@/client/components/app-error-fallback";
import { WithDeveloperStrip } from "@/client/components/developer-strip/developer-strip-slot";
import { WindowZoomRoot } from "@/client/components/window/window-zoom-root";
import { ThemeProvider } from "@/client/components/theme-provider";
import { TooltipProvider } from "@/client/components/ui/tooltip";
import { SetupHost } from "@/client/components/setup/setup-host";
import { ChromeInsetProvider } from "@/client/hooks/use-chrome-inset";
import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { useTabRouters } from "@/client/hooks/use-tab-routers";
import { resolveComputerFileBase } from "@/client/lib/computer-file-url";
import { ICON_CONTEXT_VALUE } from "@/client/lib/icon-context";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { getTabRouter } from "@/client/lib/tab-router-registry";
import { captureComponentError } from "@/client/lib/capture-exception";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";
import { QueryClientProvider } from "@tanstack/react-query";
import { CatchBoundary, RouterContextProvider } from "@tanstack/react-router";
import { useAtomValue, useStore } from "jotai";
import { type ComponentProps, useState } from "react";
import { appTabsAtom } from "./app-tabs";
import { startTabGroupsFromZero } from "./tab-groups";
import { SCREEN_ROUTES } from "@/shared/window/window-href";
import { useBootMarks } from "./boot-marks";
import { WindowShell } from "./window-shell";

// Resolve the computer file channel once at boot so file URLs derive locally
// from a host path; not awaited, so it never holds up the first render.
void resolveComputerFileBase();

/**
 * The app window: its tabs across the bar, each a router of its own kept
 * mounted and live behind the one on screen, and around them what the window
 * keeps once whatever tab is up: the rail, the drafts, the window's browser,
 * and its chords.
 *
 * A first launch has no workspace until setup's first step places one, so
 * the window draws setup alone, and loads again once the workspace runs.
 */
export function AppWindow() {
  return window.api.initialSetupState?.facts.hasWorkspace === false ? (
    <SetupWindow />
  ) : (
    <WorkspaceWindow />
  );
}

/**
 * The window's shell above the developer band, whose debug pages open as a
 * built-in page does: the group's debug tab brought up, or a new one.
 */
function WindowContent(props: ComponentProps<typeof WindowShell>) {
  return (
    <WithDeveloperStrip
      onOpenDebugPages={() => {
        openBuiltInPage(SCREEN_ROUTES.debug);
      }}
    >
      <WindowShell {...props} />
    </WithDeveloperStrip>
  );
}

/** The window before the workspace has a folder: setup over the window's own ground. */
function SetupWindow() {
  return (
    <QueryClientProvider client={sharedQueryClient}>
      <ThemeProvider>
        {/* oxlint-disable-next-line studio/one-tooltip-provider -- the window's own provider, outside every tab's router */}
        <TooltipProvider>
          <IconContext.Provider value={ICON_CONTEXT_VALUE}>
            <WindowZoomRoot>
              <WithDeveloperStrip>
                <ChromeInsetProvider top={TOOLBAR_HEIGHT}>
                  <div className="relative h-full bg-ground">
                    <SetupHost />
                  </div>
                </ChromeInsetProvider>
              </WithDeveloperStrip>
            </WindowZoomRoot>
          </IconContext.Provider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function WorkspaceWindow() {
  useBootMarks();
  // Before the tabs are read, so a window that has kept no tab groups opens
  // on none of what an earlier build left in them.
  const store = useStore();
  useState(() => {
    startTabGroupsFromZero(store);
  });
  const model = useAtomValue(appTabsAtom);
  const routers = useTabRouters(model.tabs);
  const activeRouter = getTabRouter(model.selectedId);
  return (
    <QueryClientProvider client={sharedQueryClient}>
      <ThemeProvider>
        {/* The window's one TooltipProvider for its own chrome; each tab's
          root route keeps its own for what the tab draws. */}
        {/* oxlint-disable-next-line studio/one-tooltip-provider -- the window's own provider, outside every tab's router */}
        <TooltipProvider>
          <CatchBoundary
            errorComponent={AppErrorFallback}
            getResetKey={() => "window"}
            onCatch={captureComponentError}
          >
            <IconContext.Provider value={ICON_CONTEXT_VALUE}>
              <WindowZoomRoot>
                {activeRouter ? (
                  <RouterContextProvider router={activeRouter}>
                    <WindowContent routers={routers} tabs={model.tabs} />
                  </RouterContextProvider>
                ) : null}
              </WindowZoomRoot>
            </IconContext.Provider>
          </CatchBoundary>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
