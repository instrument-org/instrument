import { useFileOpenTarget } from "@/client/hooks/use-file-open-target";
import { useOpenInApp } from "@/client/hooks/use-open-in-app";
import { type OutsideApp } from "@/client/hooks/use-open-target";
import { cn, osConventions } from "@/client/lib/utils";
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
import { type MenuComponents } from "./ui/menu-components";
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
  triggerProps,
  ...contentProps
}: Omit<ComponentProps<typeof TooltipContent>, "children" | "content"> & {
  /** Where an Option-click opens it; none for an item that has no way out, whose tooltip is as it was. */
  app: OutsideApp | undefined;
  children: ReactElement;
  /** The tooltip the item has without Option held. */
  content?: ReactNode;
  /** What the line names the item by where it has no tooltip of its own. */
  detail?: ReactNode;
  /** Props the trigger is handed on to the item, as a context menu's. */
  triggerProps?: Omit<ComponentProps<typeof TooltipTrigger>, "asChild">;
}) {
  const hasTooltip = content !== undefined && content !== null;
  const hint = useOutsideHint(hasTooltip);
  if (!app) {
    return hasTooltip ? (
      <Tooltip>
        <TooltipTrigger asChild {...triggerProps}>
          {children}
        </TooltipTrigger>
        <TooltipContent {...contentProps}>{content}</TooltipContent>
      </Tooltip>
    ) : (
      children
    );
  }
  return (
    <Tooltip onOpenChange={hint.onOpenChange} open={hint.open}>
      <TooltipTrigger asChild {...triggerProps} {...hint.trigger}>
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

/**
 * The app an Option-click opens an item in, named and with its icon, or
 * undefined while it is looked up, so nothing reads as another app first.
 * Its own query: drawn only once wanted (a tooltip's line, a menu's row).
 */
function useOutsideAppName(app: OutsideApp) {
  const url = "url" in app ? app.url : undefined;
  const browser = useOpenInApp(url === undefined ? undefined : { url });
  const { data: hostPath } = useQuery({
    enabled: "hostPath" in app,
    queryFn: () => ("hostPath" in app ? app.hostPath() : ""),
    queryKey: ["outside-app-host-path", "key" in app ? app.key : ""],
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const file = useFileOpenTarget(
    hostPath === undefined || url !== undefined ? undefined : { hostPath },
  );
  if (url !== undefined) {
    return browser.isPending
      ? undefined
      : {
          iconUrl: browser.iconUrl,
          name: browser.appName ?? "Default Browser",
        };
  }
  if (hostPath === undefined || file.isPending) {
    return undefined;
  }
  return {
    iconUrl: file.iconUrl,
    name:
      file.appName ??
      ("isFolder" in app && app.isFolder
        ? osConventions().fileManager
        : "Default App"),
  };
}

/** The app's icon, or the mark for leaving the app where it has none. */
function AppMark({
  className,
  src,
}: {
  className: string;
  src: null | string;
}) {
  return (
    <IconWithFallback
      className={className}
      fallback={<ArrowSquareOutIcon className={className} />}
      src={src}
    />
  );
}

/** "Open in Safari", with the app's icon: where an Option-click opens the item. */
function OutsideHintLine({ app }: { app: OutsideApp }) {
  const named = useOutsideAppName(app);
  if (!named) {
    return null;
  }
  return (
    <p className="mb-0.5 flex items-center gap-1.5 font-medium in-data-[side=bottom]:mt-0.5 in-data-[side=bottom]:mb-0">
      <AppMark className="size-3.5" src={named.iconUrl} />
      Open in {named.name}
    </p>
  );
}

/**
 * The row of a menu the app draws that opens an item outside the app, for a
 * menu that has no list of rows to run it from (`linkMenuRows`): "Open in
 * Safari" with ⌥ Click beside it, held empty while the app is looked up.
 */
export function OutsideMenuItem({
  app,
  components: { Item, Shortcut },
  run,
}: {
  app: OutsideApp;
  components: MenuComponents;
  run: () => void;
}) {
  const named = useOutsideAppName(app);
  return (
    <Item className={cn(!named && "invisible")} disabled={!named} onClick={run}>
      <AppMark className="size-4" src={named?.iconUrl ?? null} />
      <span>Open in {named?.name}</span>
      <Shortcut>{osConventions().altClick}</Shortcut>
    </Item>
  );
}
