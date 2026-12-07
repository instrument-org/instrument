import {
  type OpenInAppTarget,
  useOpenInApp,
} from "@/client/hooks/use-open-in-app";
import { cn, isMacOS } from "@/client/lib/utils";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { useState } from "react";

import { IconWithFallback } from "./icon-with-fallback";
import { OpenWithDropdown, OpenWithMenu } from "./open-with-menu";
import { type MenuComponents } from "./ui/menu-components";

/**
 * The app a file or folder opens in outside Instrument, as its icon at the
 * end of the address field: it says what the thing is by the app people know
 * it from.
 *
 * Where the system can list every app that takes a file (macOS), the icon and
 * a caret beside it open the Open With list every menu has, the default app
 * first. Elsewhere there is nothing to choose between, so a
 * press opens it there: pointed at or focused, the icon grows leftward over
 * the field's tail to say where, and all of it opens, so a quick press on
 * the icon lands before the words arrive.
 *
 * The control's box never changes size or moves. While the app is still being
 * looked up the box is held empty, so the field never shifts and nothing
 * flashes in.
 */
export function OpenInAppButton({
  className,
  target,
}: {
  className?: string;
  target: OpenInAppTarget;
}) {
  const app = useOpenInApp(target);
  const file = "hostPath" in target ? target : undefined;
  const [isMenuOpen, setMenuOpen] = useState(false);
  const icon = (
    <IconWithFallback
      className="size-3.5"
      fallback={
        <ArrowSquareOutIcon className="size-3.5 text-muted-foreground group-hover/openin:text-foreground" />
      }
      src={app.iconUrl}
    />
  );

  if (file && isMacOS()) {
    return (
      <span className={cn("relative flex h-5.5 w-9 shrink-0", className)}>
        {app.isPending ? null : (
          <OpenWithDropdown
            align="end"
            file={file}
            onOpenChange={setMenuOpen}
            tooltip="Open With"
          >
            <button
              className={cn(
                "group/openin flex h-5.5 w-full cursor-default items-center justify-center gap-0.5 rounded-full outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                isMenuOpen && "bg-foreground/8",
              )}
              type="button"
            >
              {icon}
              <CaretDownIcon className="size-3 text-muted-foreground group-hover/openin:text-foreground" />
            </button>
          </OpenWithDropdown>
        )}
      </span>
    );
  }

  const grown =
    "group-hover/openin:max-w-[min(15rem,45cqw)] group-hover/openin:opacity-100 group-has-focus-visible/openin:max-w-[min(15rem,45cqw)] group-has-focus-visible/openin:opacity-100";
  return (
    <span className={cn("relative size-5.5 shrink-0", className)}>
      {app.isPending ? null : (
        <span className="group/openin absolute top-0 right-0 z-10 flex h-5.5 items-center rounded-full bg-[var(--field-fill,var(--card))]">
          <span className="pointer-events-none absolute inset-0 rounded-full group-hover/openin:bg-foreground/8 group-has-focus-visible/openin:bg-foreground/8" />
          <button
            aria-label={app.label}
            className="relative flex h-5.5 cursor-default items-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onClick={app.open}
            type="button"
          >
            {/* Bounded by the row rather than by the field, which it is drawn
                over: a narrow row keeps most of the path readable. */}
            <span
              className={cn(
                "relative max-w-0 overflow-hidden opacity-0 transition-[max-width,opacity] duration-150 ease-out",
                grown,
              )}
            >
              <span className="block truncate pr-1 pl-2.5 text-xs whitespace-nowrap text-foreground">
                {app.label}
              </span>
            </span>
            <span className="relative grid size-5.5 shrink-0 place-items-center">
              {icon}
            </span>
          </button>
        </span>
      )}
    </span>
  );
}

/**
 * The same way out, in a menu. Where the system can list every app that
 * takes a file (macOS), that is the Open With submenu with the default app
 * first; elsewhere, and for a site, there is nothing to choose between, so it
 * is one row naming the app. `leadsWithApp` puts a row for the app it
 * usually opens in ahead of the submenu, for the menu of the file or folder
 * a tab has up, whose bar has no other way out.
 */
export function OpenInAppMenuItems({
  leadsWithApp = false,
  menuComponents,
  target,
}: {
  leadsWithApp?: boolean;
  menuComponents: MenuComponents;
  target: OpenInAppTarget;
}) {
  const { Item } = menuComponents;
  const app = useOpenInApp(target);
  const appRow = (
    <Item onClick={app.open}>
      <IconWithFallback
        className="size-4"
        fallback={<ArrowSquareOutIcon className="size-4" />}
        src={app.iconUrl}
      />
      <span>
        {leadsWithApp && app.appName ? `Open in ${app.appName}` : app.label}
      </span>
    </Item>
  );
  if ("hostPath" in target && isMacOS()) {
    return (
      <>
        {leadsWithApp && appRow}
        <OpenWithMenu file={target} menuComponents={menuComponents} />
      </>
    );
  }
  return appRow;
}
