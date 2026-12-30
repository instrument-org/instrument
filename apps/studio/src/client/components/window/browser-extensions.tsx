import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import {
  FIELD_CHIP,
  FIELD_CHIP_PRESSED,
} from "@/client/components/window/app-chip";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { WindowContext } from "@/client/components/window/context";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { toast } from "@/client/lib/toast";
import { cn, isLinux, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import {
  BROWSER_EXTENSIONS_SESSION,
  type BrowserExtension,
  CHROME_WEB_STORE_URL,
  chromeWebStorePageOf,
  desktopAppSteps,
  type ExtensionElsewhere,
} from "@/shared/browser-extensions";
import { SCREENS } from "@/shared/instrument-screens";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { PuzzlePieceIcon } from "@phosphor-icons/react/PuzzlePiece";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { useContext, useEffect, useState } from "react";

export type { BrowserExtension };

/**
 * The extensions the in-app browser runs, kept current, and asked after
 * again each time the window comes to the front, since that is when a person
 * is back from approving this browser in an extension's own app.
 */
export function useBrowserExtensions(): BrowserExtension[] {
  const { data } = useQuery(
    rpcClient.browserExtensions.live.list.experimental_liveOptions(),
  );
  const extensions = data ?? [];
  const { data: windowFocusChanged } = useQuery(
    rpcClient.utils.events.windowFocusChanged.experimental_liveOptions(),
  );
  const hasDesktopApp = extensions.some((extension) => extension.desktopApp);
  useEffect(() => {
    if (hasDesktopApp) {
      void rpcClient.browserExtensions.recheck.call({}).catch(() => {});
    }
  }, [windowFocusChanged, hasDesktopApp]);
  return extensions;
}

/** The extensions on the person's other computers that are not on this one, kept current. */
export function useExtensionsElsewhere(): ExtensionElsewhere[] {
  const { data } = useQuery(
    rpcClient.browserExtensions.live.elsewhere.experimental_liveOptions(),
  );
  return data ?? [];
}

/**
 * Hands the extensions a chord pressed in the window's own controls (the
 * address bar, a chat's box, the sidebar) that nothing there took, as
 * Chrome's extension shortcuts work anywhere in its window; a page's keys
 * reach them in main ahead of the page. Main keeps every chord the app
 * answers for the app.
 */
export function useExtensionKeys() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !(event.altKey || event.ctrlKey || event.metaKey)
      ) {
        return;
      }
      void safe(
        rpcClient.browserExtensions.pressKey.call({
          alt: event.altKey,
          code: event.code,
          control: event.ctrlKey,
          key: event.key,
          meta: event.metaKey,
          shift: event.shiftKey,
        }),
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}

/** What the row, the puzzle menu and the Extensions page do to an extension. */
export function useExtensionActions() {
  const appWindow = useContext(WindowContext);
  const openExternalLink = useOpenExternalLink();
  const queryClient = useQueryClient();
  const nameOf = (id: string) =>
    queryClient
      .getQueryData(
        rpcClient.browserExtensions.live.list.experimental_liveKey(),
      )
      ?.find((extension) => extension.id === id)?.name;
  const { mutate: remove } = useMutation(
    rpcClient.browserExtensions.remove.mutationOptions({
      onError: (error, { id }) => {
        toast.error("Couldn’t remove the extension", {
          cause: error,
          line: nameOf(id),
        });
      },
    }),
  );
  const { mutate: setEnabled } = useMutation(
    rpcClient.browserExtensions.setEnabled.mutationOptions({
      onError: (error, { enabled, id }) => {
        toast.error(
          enabled
            ? "Couldn’t turn on the extension"
            : "Couldn’t turn off the extension",
          { cause: error, line: nameOf(id) },
        );
      },
    }),
  );
  const { mutate: acceptUpdate } = useMutation(
    rpcClient.browserExtensions.acceptUpdate.mutationOptions({
      onError: (error, { id }) => {
        toast.error("Couldn’t update the extension", {
          cause: error,
          line: nameOf(id),
        });
      },
    }),
  );
  const { mutate: setPinned } = useMutation(
    rpcClient.browserExtensions.setPinned.mutationOptions(),
  );
  const { mutate: setWithoutDesktopApp } = useMutation(
    rpcClient.browserExtensions.setWithoutDesktopApp.mutationOptions(),
  );
  const { mutate: openDesktopApp } = useMutation(
    rpcClient.browserExtensions.openDesktopApp.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t open the app", { cause: error });
      },
    }),
  );
  // The store's own install button only works in the in-app browser, so
  // its pages open in a tab of the window; a browser with no window (a
  // task's) sends them to the default browser instead.
  const openStore = (url: string = CHROME_WEB_STORE_URL) => {
    if (appWindow) {
      appWindow.openPage(url, { gesture: "newTab" });
    } else {
      openExternalLink(url, { addReferral: false });
    }
  };
  return {
    acceptUpdate: (extension: BrowserExtension, version: string) => {
      acceptUpdate({ id: extension.id, version });
    },
    manage: () => {
      if (appWindow) {
        openBuiltInPage(SCREENS.extensions.href);
      }
    },
    openDesktopApp: (extension: BrowserExtension) => {
      openDesktopApp({ id: extension.id });
    },
    openOptions: (extension: BrowserExtension) => {
      if (appWindow && extension.optionsPage) {
        appWindow.openPage(extension.optionsPage, { gesture: "newTab" });
      }
    },
    openStore,
    openStorePage: (extension: BrowserExtension) => {
      openStore(chromeWebStorePageOf(extension.id));
    },
    remove: (extension: BrowserExtension) => {
      remove({ id: extension.id });
    },
    setEnabled: (extension: BrowserExtension, enabled: boolean) => {
      setEnabled({ enabled, id: extension.id });
    },
    setPinned: (extension: BrowserExtension, pinned: boolean) => {
      setPinned({ id: extension.id, pinned });
    },
    setWithoutDesktopApp: (extension: BrowserExtension, without: boolean) => {
      setWithoutDesktopApp({ id: extension.id, without });
    },
  };
}

/**
 * An extension's own icon, as the store shows it. One whose manifest names
 * none gets the icon of its button, which the browser session's `crx:`
 * handler serves while it runs, and one whose icon does not load the puzzle
 * piece.
 */
export function ExtensionIcon({
  className,
  extension,
}: {
  className: string;
  extension: Pick<BrowserExtension, "enabled" | "icon" | "id">;
}) {
  const [failed, setFailed] = useState<string>();
  const src =
    extension.icon ??
    `crx://extension-icon/${extension.id}/32/1?partition=${BROWSER_EXTENSIONS_SESSION}`;
  if ((!extension.enabled && !extension.icon) || failed === src) {
    return <PuzzlePieceIcon className={className} />;
  }
  return (
    <img
      alt=""
      className={className}
      onError={() => {
        setFailed(src);
      }}
      src={src}
    />
  );
}

/** The line saying an extension's main job does not work here, set apart so it is read before the extension is added or kept. */
export function NotWorkingNote({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg bg-warning-500/10 px-3 py-2.5 text-[13px] ring-1 ring-warning-500/30",
        className,
      )}
    >
      <WarningCircleIcon className="mt-0.5 size-4 shrink-0 text-warning-700 dark:text-warning-300" />
      <p>{children}</p>
    </div>
  );
}

/** Whether an extension's desktop app refuses this browser, which the person can change in that app. */
export function canConnect(extension: BrowserExtension): boolean {
  return extension.connection === "refused" && extension.desktopApp !== null;
}

/**
 * Whether an extension's button shows the way to connect its desktop app in
 * place of opening it: the app refuses this browser and the person has not
 * chosen to use the extension without it.
 */
export function isRefused(extension: BrowserExtension): boolean {
  return canConnect(extension) && !extension.withoutDesktopApp;
}

/**
 * Connecting an extension to its desktop app, for whatever offers it:
 * `connect` opens the app with the card of steps beside it, `isWaiting` is
 * true from that press until the card closes, and `cancel` closes the card.
 */
export function useConnectDesktopApp(extension: BrowserExtension) {
  const actions = useExtensionActions();
  const { mutate: closeSteps } = useMutation(
    rpcClient.browserExtensions.closeDesktopAppSteps.mutationOptions(),
  );
  // Connect was pressed and the list has yet to say the card is up.
  const [isOpening, setOpening] = useState(false);
  if (isOpening && extension.stepsCardUp) {
    setOpening(false);
  }
  return {
    cancel: () => {
      setOpening(false);
      closeSteps({ id: extension.id });
    },
    connect: () => {
      setOpening(true);
      actions.openDesktopApp(extension);
    },
    isWaiting: isOpening || extension.stepsCardUp,
  };
}

/**
 * The way to connect an extension to its desktop app, for its button's
 * popover: what connecting gets, and Connect, which opens the app with the
 * steps on a card beside it and waits here until the app takes this
 * browser. On a system where the app has no screen for that, the way to use
 * the extension on its own. Sign in instead lets the button open the
 * extension as it is from then on, and `onUseWithoutApp` opens it now.
 */
export function ConnectDesktopApp({
  extension,
  onDismiss,
  onUseWithoutApp,
}: {
  extension: BrowserExtension;
  onDismiss: () => void;
  onUseWithoutApp: () => void;
}) {
  const actions = useExtensionActions();
  const openExternalLink = useOpenExternalLink();
  const { cancel, connect, isWaiting } = useConnectDesktopApp(extension);
  const appName = extension.desktopApp?.name ?? extension.name;
  const help = extension.desktopApp?.help;
  const hasSteps =
    desktopAppSteps(
      appName,
      isMacOS() ? "mac" : isLinux() ? "linux" : "windows",
    ) !== null;
  const useWithoutApp = () => {
    actions.setWithoutDesktopApp(extension, true);
    onUseWithoutApp();
  };
  // Inside the app only the other app's icon shows; the two together are for
  // the card that stands beside that app. The buttons are at the right, the
  // main one last.
  const { left, line, right, title } = !hasSteps
    ? {
        title: `Sign in to ${appName}`,
        line: `${appName} can’t connect to ${APP_NAME} on this computer, so sign in from the extension instead.`,
        left: null,
        right: (
          <>
            {help && (
              <Button
                onClick={() => {
                  openExternalLink(help, { addReferral: false });
                }}
                size="xs"
                className="text-foreground"
                variant="outline"
              >
                Read more
              </Button>
            )}
            <Button onClick={useWithoutApp} size="xs" variant="brand">
              Sign in
            </Button>
          </>
        ),
      }
    : isWaiting
      ? {
          title: `Finish in ${appName}`,
          line: `The steps are beside the ${appName} window.`,
          left: (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Spinner className="size-3" delay={0} />
              Waiting
            </span>
          ),
          right: (
            <>
              <Button
                onClick={() => {
                  cancel();
                  onDismiss();
                }}
                size="xs"
                className="text-foreground"
                variant="outline"
              >
                Cancel
              </Button>
              <Button
                onClick={connect}
                className="text-foreground"
                size="xs"
                variant="outline"
              >
                Open {appName}
              </Button>
            </>
          ),
        }
      : {
          title: `Connect ${appName}`,
          line: `Fill passwords from the ${appName} app without signing in again.`,
          left: (
            <button
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={useWithoutApp}
              type="button"
            >
              Sign in instead
            </button>
          ),
          right: (
            <>
              <Button
                onClick={onDismiss}
                className="text-foreground"
                size="xs"
                variant="outline"
              >
                Not now
              </Button>
              <Button onClick={connect} size="xs" variant="brand">
                Connect
              </Button>
            </>
          ),
        };
  return (
    <div className="flex gap-3 text-[13px] leading-5">
      <ExtensionIcon className="mt-0.5 size-8 shrink-0" extension={extension} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{line}</p>
        <div className="mt-3.5 flex items-center gap-1.5">
          {left}
          <span className="flex-1" />
          {right}
        </div>
      </div>
    </div>
  );
}

/**
 * The Extensions page's line for an extension whose desktop app refuses
 * this browser: one line and Connect, which opens the app with the steps
 * beside it, then waits until the app takes this browser. Connecting is
 * something more the person can set up and nothing is broken without it,
 * so it is a quiet note and not a warning.
 */
export function ConnectDesktopAppLine({
  extension,
}: {
  extension: BrowserExtension;
}) {
  const { connect, isWaiting } = useConnectDesktopApp(extension);
  const appName = extension.desktopApp?.name ?? extension.name;
  const hasSteps =
    desktopAppSteps(
      appName,
      isMacOS() ? "mac" : isLinux() ? "linux" : "windows",
    ) !== null;
  return (
    <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-[13px] ring-1 ring-border">
      <InfoIcon className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1">
        {!hasSteps
          ? `${appName} can’t connect to ${APP_NAME} on this computer, so sign in from the extension instead.`
          : isWaiting
            ? `Finish in ${appName}. The steps are beside its window.`
            : `Connect the ${appName} app to fill passwords without signing in again.`}
      </p>
      {hasSteps &&
        (isWaiting ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner className="size-3" delay={0} />
            Waiting
          </span>
        ) : (
          <Button
            onClick={connect}
            className="text-foreground"
            size="xs"
            variant="outline"
          >
            Connect
          </Button>
        ))}
    </div>
  );
}

/** Whether a page's address is one of an extension's own, which the row marks as such. */
export function isExtensionPageUrl(url: string): boolean {
  return url.startsWith("chrome-extension://");
}

/**
 * Ahead of an extension's own page's address, where a browser puts it: a
 * puzzle piece and the extension's name, and on a press, what the page is.
 */
export function ExtensionPageBadge({ url }: { url: string }) {
  const [isOpen, setOpen] = useState(false);
  useCloseOnWindowBlur(isOpen, () => {
    setOpen(false);
  });
  const extensions = useBrowserExtensions();
  const id = new URL(url).host;
  const name = extensions.find((extension) => extension.id === id)?.name;
  return (
    <Popover onOpenChange={setOpen} open={isOpen}>
      <PopoverTrigger
        aria-label="Extension page"
        className={cn(
          FIELD_CHIP,
          FIELD_CHIP_PRESSED,
          "max-w-48 min-w-0 gap-1 text-muted-foreground",
        )}
      >
        <PuzzlePieceIcon className="size-3.5 shrink-0" />
        <span className="truncate">{name ?? "Extension"}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <PuzzlePieceIcon className="size-4 shrink-0" />
          You’re looking at an extension’s page.
        </p>
        <p className="mt-1.5 text-muted-foreground">
          {name
            ? `This page is part of ${name}, not a site on the web.`
            : "This page is part of an extension, not a site on the web."}
        </p>
      </PopoverContent>
    </Popover>
  );
}
