import { useFileOpenTarget } from "@/client/hooks/use-file-open-target";
import { useOpenInApp } from "@/client/hooks/use-open-in-app";
import { type OutsideApp } from "@/client/hooks/use-open-target";
import { osConventions } from "@/client/lib/utils";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { useQuery } from "@tanstack/react-query";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { createOutsideHint, isAltAlone } from "@/client/lib/outside-hint";

import { IconWithFallback } from "./icon-with-fallback";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * Whether Option alone is held in this window, by its keys: pressed alone,
 * let go, another key joining, the window losing the keyboard, or a menu
 * coming up, after which nothing is held until the next press.
 */
const altAloneHeld = (() => {
  let isHeld = false;
  const listeners = new Set<() => void>();
  const set = (next: boolean) => {
    if (next !== isHeld) {
      isHeld = next;
      for (const listener of listeners) {
        listener();
      }
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    set(event.key === "Alt" && isAltAlone(event));
  };
  const onKeyUp = (event: KeyboardEvent) => {
    set(event.key !== "Alt" && isAltAlone(event));
  };
  const letGo = () => {
    set(false);
  };
  return {
    get: () => isHeld,
    subscribe: (listener: () => void) => {
      if (listeners.size === 0) {
        window.addEventListener("keydown", onKeyDown, { capture: true });
        window.addEventListener("keyup", onKeyUp, { capture: true });
        window.addEventListener("blur", letGo);
        window.addEventListener("contextmenu", letGo, { capture: true });
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          window.removeEventListener("keydown", onKeyDown, { capture: true });
          window.removeEventListener("keyup", onKeyUp, { capture: true });
          window.removeEventListener("blur", letGo);
          window.removeEventListener("contextmenu", letGo, { capture: true });
          isHeld = false;
        }
      };
    },
  };
})();

/**
 * The line an item's tooltip adds while Option is held over it (`OutsideHintTooltip`):
 * whether it shows, whether the tooltip is open, and the handlers its
 * trigger takes. The item's own tooltip opens and closes as it always has;
 * `hasTooltip` false is an item with none, whose tooltip is the line alone
 * while Option is held.
 */
function useOutsideHint(hasTooltip: boolean) {
  const [isShown, setShown] = useState(false);
  const [isOwnOpen, setOwnOpen] = useState(false);
  const [hint] = useState(() =>
    createOutsideHint({
      onChange: (shown, { hasRested }) => {
        setShown(shown);
        // Radix's own delay never ends in an open while the line holds the
        // tooltip open, so a pointer that has rested as long keeps it.
        if (!shown && hasRested) {
          setOwnOpen(hasTooltip);
        }
      },
    }),
  );
  const isHeld = useSyncExternalStore(altAloneHeld.subscribe, altAloneHeld.get);
  useEffect(() => {
    hint.held(isHeld);
  }, [hint, isHeld]);
  useEffect(
    () => () => {
      hint.leave();
    },
    [hint],
  );
  const fromPointer = (event: React.PointerEvent) => isAltAlone(event);
  return {
    isShown,
    onOpenChange: (open: boolean) => {
      setOwnOpen(open && hasTooltip);
    },
    open: isShown || isOwnOpen,
    trigger: {
      "data-opens-outside": "",
      onPointerDown: () => {
        hint.press();
      },
      onPointerEnter: (event: React.PointerEvent) => {
        hint.enter(fromPointer(event));
      },
      onPointerLeave: () => {
        hint.leave();
      },
      onPointerMove: (event: React.PointerEvent) => {
        hint.held(fromPointer(event));
      },
    },
  };
}

/**
 * An item that opens outside the app on an Option-click (Alt off macOS),
 * under the tooltip it already has: while Option alone is held over it, the
 * tooltip opens with "Open in Safari" (the app the click hands it to) on
 * the side away from the item, so the line the person was reading stays
 * where it was. An item with no tooltip of its own (`content` none) shows
 * the line alone then, over `detail`.
 *
 * Its trigger is marked `data-opens-outside`, which keeps a held Alt from
 * putting up the sidebar's group numbers while the pointer is on it
 * (`useHeldChordHints`).
 */
export function OutsideHintTooltip({
  app,
  children,
  content,
  detail,
  ...contentProps
}: Omit<ComponentProps<typeof TooltipContent>, "children" | "content"> & {
  /** Where an Option-click opens it; none for an item that has no way out, whose tooltip is as it was. */
  app: OutsideApp | undefined;
  children: ReactElement;
  /** The tooltip the item has without Option held. */
  content?: ReactNode;
  /** What the line names the item by where it has no tooltip of its own. */
  detail?: ReactNode;
}) {
  const hasTooltip = content !== undefined && content !== null;
  const hint = useOutsideHint(hasTooltip);
  if (!app) {
    return hasTooltip ? (
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent {...contentProps}>{content}</TooltipContent>
      </Tooltip>
    ) : (
      children
    );
  }
  return (
    <Tooltip onOpenChange={hint.onOpenChange} open={hint.open}>
      <TooltipTrigger asChild {...hint.trigger}>
        {children}
      </TooltipTrigger>
      <TooltipContent {...contentProps}>
        {/* Away from the item whichever side the tooltip took. */}
        <div className="flex flex-col in-data-[side=bottom]:flex-col-reverse">
          {hint.isShown && <OutsideHintLine app={app} />}
          <div>{hasTooltip ? content : detail}</div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/** "Open in Safari", with the app's icon: where an Option-click opens the item. */
function OutsideHintLine({ app }: { app: OutsideApp }) {
  return "url" in app ? (
    <BrowserLine url={app.url} />
  ) : (
    <FileAppLine app={app} />
  );
}

function BrowserLine({ url }: { url: string }) {
  const browser = useOpenInApp({ url });
  return (
    <AppLine
      iconUrl={browser.iconUrl}
      name={
        browser.isPending ? undefined : (browser.appName ?? "Default Browser")
      }
    />
  );
}

function FileAppLine({
  app,
}: {
  app: Extract<OutsideApp, { hostPath: unknown }>;
}) {
  const { data: hostPath } = useQuery({
    queryFn: app.hostPath,
    queryKey: ["outside-hint-host-path", app.key],
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const target = useFileOpenTarget(
    hostPath === undefined ? undefined : { hostPath },
  );
  const name =
    target.appName ??
    (app.isFolder ? osConventions().fileManager : "Default App");
  return (
    <AppLine
      iconUrl={target.iconUrl}
      name={hostPath === undefined || target.isPending ? undefined : name}
    />
  );
}

/** The line itself, held empty until the app is named so it never reads as another first. */
function AppLine({
  iconUrl,
  name,
}: {
  iconUrl: null | string;
  name: string | undefined;
}) {
  if (name === undefined) {
    return null;
  }
  return (
    <p className="mb-0.5 flex items-center gap-1.5 font-medium in-data-[side=bottom]:mt-0.5 in-data-[side=bottom]:mb-0">
      <IconWithFallback
        className="size-3.5"
        fallback={<ArrowSquareOutIcon className="size-3.5" />}
        src={iconUrl}
      />
      Open in {name}
    </p>
  );
}
