import { useSharedFileOpenTarget } from "@/client/hooks/use-file-open-target";
import { useOpenFile } from "@/client/hooks/use-open-file";
import {
  type OpenInAppTarget,
  useOpenInApp,
} from "@/client/hooks/use-open-in-app";
import { cn, isMacOS } from "@/client/lib/utils";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";

import { IconWithFallback } from "./icon-with-fallback";
import { OpenWithMenu } from "./open-with-menu";
import { type MenuComponents } from "./ui/menu-components";

/**
 * The way out to another app, in a menu: a row for the app a file, folder or
 * site usually opens in, then,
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
  // While the app is looked up the row is held empty, so it never reads as
  // some other app first.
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
