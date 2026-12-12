import { useSharedFileOpenTarget } from "@/client/hooks/use-file-open-target";
import { useOpenFile } from "@/client/hooks/use-open-file";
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
 * The same way out, in a menu: a row for the app it usually opens in, then,
 * where the system can list every app that takes a file (macOS), the Open
 * With submenu with the default app first. Elsewhere, and for a site, there
 * is nothing to choose between, so the row is all there is.
 *
 * Given others, it is for all of them together, as the Finder's Open With is
 * for a selection: the row is there only where one app opens every one of
 * them, and the submenu lists the apps they all open in.
 */
export function OpenInAppMenuItems({
  keys,
  menuComponents,
  others = [],
  target,
}: {
  /** The click beside the app's row that does the same, where the surface's click does. */
  keys?: string | undefined;
  menuComponents: MenuComponents;
  /** The rest of a selection the file is opened with. */
  others?: readonly { hostPath: string }[];
  target: OpenInAppTarget;
}) {
  const { Item, Shortcut } = menuComponents;
  const app = useOpenInApp(target);
  const file = "hostPath" in target ? target : undefined;
  const group = file && others.length > 0 ? [file, ...others] : [];
  const together = useSharedFileOpenTarget(group);
  const openFile = useOpenFile();
  const row =
    group.length === 0
      ? {
          iconUrl: app.iconUrl,
          isPending: app.isPending,
          label: app.isPending
            ? ""
            : app.appName
              ? `Open in ${app.appName}`
              : app.label,
          open: app.open,
        }
      : together.appName || together.isPending
        ? {
            iconUrl: together.iconUrl,
            isPending: together.isPending,
            label: together.appName ? `Open in ${together.appName}` : "",
            open: () => {
              for (const each of group) {
                openFile(each);
              }
            },
          }
        : undefined;
  // While the app is looked up the row is held empty, as the button's box is,
  // so it never reads as some other app first.
  const appRow = row ? (
    <Item
      className={cn(row.isPending && "invisible")}
      disabled={row.isPending}
      onClick={row.open}
    >
      <IconWithFallback
        className="size-4"
        fallback={<ArrowSquareOutIcon className="size-4" />}
        src={row.iconUrl}
      />
      <span>{row.label}</span>
      {keys && <Shortcut>{keys}</Shortcut>}
    </Item>
  ) : null;
  if (file && isMacOS()) {
    return (
      <>
        {appRow}
        <OpenWithMenu
          file={file}
          menuComponents={menuComponents}
          others={others}
        />
      </>
    );
  }
  return appRow;
}
