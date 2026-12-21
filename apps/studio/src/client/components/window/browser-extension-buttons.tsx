import { AdBlockingShield } from "@/client/components/icons/ad-blocking-shield";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { useWindowPointStyle } from "@/client/hooks/use-app-zoom";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { useIsTaskPageVisible } from "@/client/hooks/use-task-page-visible";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  BROWSER_EXTENSIONS_SESSION,
  type ExtensionMenuItem,
} from "@/shared/browser-extensions";
import { useMutation, useQuery } from "@tanstack/react-query";
import { APP_NAME } from "@instrument-org/shared";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { GearIcon } from "@phosphor-icons/react/Gear";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon } from "@phosphor-icons/react/PushPinSlash";
import { PowerIcon } from "@phosphor-icons/react/Power";
import { PuzzlePieceIcon } from "@phosphor-icons/react/PuzzlePiece";
import { CloseSidePanelIcon } from "@/client/components/icons/close-side-panel-icon";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/SlidersHorizontal";
import { StorefrontIcon } from "@phosphor-icons/react/Storefront";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { min } from "radashi";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { AdBlockingButton, useAdBlocking } from "./ad-blocking";
import {
  type BrowserExtension,
  ExtensionIcon,
  ConnectDesktopApp,
  isRefused,
  useBrowserExtensions,
  useExtensionActions,
} from "./browser-extensions";
import {
  closeExtensionSidePanel,
  useIsExtensionSidePanelShown,
} from "./extension-side-panel";
import { PINNED_EXTENSIONS_FOLD, rowFold } from "./tab-row-folds";

/** The refusals already put to the person this launch, by extension id, so each is said once. */
const noticed = new Set<string>();

/**
 * The pinned buttons already drawn this launch, by extension id. A toolbar
 * mounts again on every tab switch, so only a button pinned or installed
 * since it was first seen grows in, as `AnimatePresence initial={false}`
 * does; until the first pinned list arrives (`isSeen`), nothing does.
 */
const drawnPins = { ids: new Set<string>(), isSeen: false };

/** The pinned buttons that grow in on this draw: none before the first list. */
function enteringPins(pinnedIds: string[]): string[] {
  return drawnPins.isSeen
    ? pinnedIds.filter((id) => !drawnPins.ids.has(id))
    : [];
}

/** Notes the pinned buttons as drawn, once a list with any has arrived. */
function markPinsDrawn(pinnedIds: string[]) {
  if (pinnedIds.length === 0 && !drawnPins.isSeen) {
    return;
  }
  drawnPins.isSeen = true;
  for (const id of pinnedIds) {
    drawnPins.ids.add(id);
  }
}

/**
 * The extensions' groups on screen, each with the element it is drawn as,
 * for the ⋮ menu of a row that folded its group away to act through
 * (`FoldedExtensionsItems`).
 */
const groups = new Set<{
  activate: (extension: BrowserExtension) => void;
  activateId: (extensionId: string) => void;
  element: () => HTMLElement | null;
  openShield: () => void;
}>();

/**
 * Presses an extension's button, as a click on it does, for its shortcut,
 * pinned or not: in the group nearest the top right of the page that has
 * the keyboard (`document.activeElement`, the page's `<webview>`), where the
 * page's own row draws it, or any group when every row folded its away.
 */
export function openExtensionPopup(extensionId: string): void {
  const page = document.activeElement?.getBoundingClientRect();
  const all = [...groups];
  const shown = all.filter(
    (group) => (group.element()?.getClientRects().length ?? 0) > 0,
  );
  const candidates = shown.length > 0 ? shown : all;
  const nearest = page
    ? min(candidates, (group) => {
        const box = group.element()?.getBoundingClientRect();
        return box
          ? Math.abs(box.right - page.right) + Math.abs(box.bottom - page.top)
          : Infinity;
      })
    : candidates[0];
  nearest?.activateId(extensionId);
}

/**
 * The browser extensions' buttons, framed as one control of the row's
 * family the way Chrome groups them, with the puzzle piece at its end:
 * every pinned extension's button, each opening its popup under itself,
 * the puzzle piece's menu listing them all with pin and more, and a
 * right-click menu on each button. An extension whose desktop app refuses
 * this browser gets an amber dot and a popover to connect it, put up once
 * by itself and again at each press of its button, until the person chooses
 * to use it without the app.
 * With nothing installed the puzzle piece stands alone, so the menu that
 * leads to the store is in sight. Ad blocking's shield leads the group, as
 * the built-in extension it is, for the page in `targetId`, which every
 * button acts on; while ad blocking is off for every site the shield shows
 * unpinned too, so blocking left off is in sight. While that page's
 * extension side panel shows, a button after the puzzle piece closes it.
 *
 * A narrow row folds the pinned buttons and the shield into the puzzle
 * piece's menu, and narrower still the whole group into its ⋮ menu
 * (`ROW_FOLDS`), which shows the group again while one of its menus or
 * cards is up.
 */
export function BrowserExtensionButtons({
  targetId,
}: {
  targetId?: BrowserTargetId | undefined;
}) {
  // A private window's pages are none of the extensions'.
  const extensions = useBrowserExtensions().filter(
    ({ enabled }) => enabled && !window.api.isPrivate,
  );
  const [shieldOpen, setShieldOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const opensShield = useRef(false);
  const hasPinned = extensions.some((extension) => extension.pinned);
  const isPanelShown = useIsExtensionSidePanelShown(targetId);
  // The buttons show and act on the row's own page, as each window's row
  // does in Chrome; a split has a row per side.
  const tabId = useGuest(targetId)?.webContentsId;
  const shown = useIsTaskPageVisible();
  const listRef = useRef<HTMLElement>(null);
  const [buttonMenu, setButtonMenu] = useState<null | {
    extension: BrowserExtension;
    x: number;
    y: number;
  }>(null);
  const [noticeId, setNoticeId] = useState<null | string>(null);
  // Extensions let through to their own button while the list still reads
  // them as refused, after Sign in instead.
  const passing = useRef(new Set<string>());
  const pointStyle = useWindowPointStyle(buttonMenu ?? { x: 0, y: 0 });
  useCloseOnWindowBlur(buttonMenu !== null, () => {
    setButtonMenu(null);
  });

  // The list draws every extension's button in its own shadow root; a
  // sheet of ours there makes each the row's kind of control (a 28px glyph
  // that fills only on hover or while its popup is open), hides the
  // unpinned ones and dots the refused.
  const unpinned = extensions.filter((extension) => !extension.pinned);
  const refused = extensions.filter(isRefused);
  const pinnedIds = extensions
    .filter((extension) => extension.pinned)
    .map((extension) => extension.id);
  const entering = enteringPins(pinnedIds);
  useEffect(() => {
    markPinsDrawn(pinnedIds);
  });
  const sheet = [
    ":host{gap:2px}",
    ".action{width:28px;height:28px;border-radius:var(--radius-md);background-size:16px 16px}",
    // Filled on hover and while its popup is open, as the bar's own
    // controls are while their menu is.
    '.action:hover,.action[aria-expanded="true"]{background-color:color-mix(in srgb,var(--foreground) 8%,transparent)}',
    "@keyframes extension-enter{from{width:0;opacity:0;transform:scale(.6)}to{width:28px;opacity:1;transform:scale(1)}}",
    ...entering.map(
      (id) =>
        `@media(prefers-reduced-motion:no-preference){#${id}{animation:extension-enter 360ms cubic-bezier(.2,.8,.2,1)}}`,
    ),
    ...unpinned.map((extension) => `#${extension.id}{display:none}`),
    ...refused.map(
      (extension) =>
        `#${extension.id}::before{content:"";position:absolute;top:3px;right:3px;width:6px;height:6px;border-radius:9999px;background:var(--color-warning-500);box-shadow:0 0 0 1.5px var(--background)}`,
    ),
  ].join("");
  // Before paint, so a list put up with a tab draws its buttons in our
  // style from its first frame.
  useLayoutEffect(() => {
    const root = listRef.current?.shadowRoot;
    if (!root) {
      return;
    }
    let style = root.querySelector<HTMLStyleElement>("style[data-pins]");
    if (!style) {
      style = document.createElement("style");
      style.dataset.pins = "";
      root.appendChild(style);
    }
    style.textContent = sheet;
  }, [sheet]);

  // A refusal is put to the person once, in a tab they are looking at.
  const firstRefused = refused.find((extension) => !noticed.has(extension.id));
  useEffect(() => {
    if (shown && firstRefused) {
      noticed.add(firstRefused.id);
      // oxlint-disable-next-line react/set-state-in-effect -- a refusal arrives in the live extension list, and is marked in the module's `noticed` set as it is put up
      setNoticeId(firstRefused.id);
    }
  }, [shown, firstRefused]);

  // The notice reads the live list, so it goes once the app takes this
  // browser, which the focus recheck finds when the person comes back from
  // approving it there; a connection gets a word of its own.
  const notice = refused.find((extension) => extension.id === noticeId) ?? null;
  const connectedName = extensions.find(
    (extension) =>
      extension.id === noticeId && extension.connection === "connected",
  )?.desktopApp?.name;
  useEffect(() => {
    if (connectedName) {
      // oxlint-disable-next-line react/set-state-in-effect -- a connection arrives in the live extension list, and is toasted as the notice goes
      setNoticeId(null);
      toast.success(`${connectedName} is connected to ${APP_NAME}.`);
    }
  }, [connectedName]);

  const puzzleRef = useRef<HTMLButtonElement>(null);
  const activate = (extension: BrowserExtension) => {
    const button = listRef.current?.shadowRoot?.querySelector<HTMLElement>(
      `#${CSS.escape(extension.id)}`,
    );
    if (button && button.getClientRects().length > 0) {
      button.click();
      return;
    }
    // An unpinned extension has no button in sight, so its popup opens
    // under the puzzle piece, where Chrome shows its button while it is open.
    const anchor = puzzleRef.current?.getBoundingClientRect();
    void window.browserAction?.activate(BROWSER_EXTENSIONS_SESSION, {
      anchorRect: {
        height: anchor?.height ?? 0,
        width: anchor?.width ?? 0,
        x: anchor?.left ?? 0,
        y: anchor?.top ?? 0,
      },
      eventType: "click",
      extensionId: extension.id,
      tabId: tabId ?? -1,
    });
  };
  const press = (extension: BrowserExtension) => {
    if (isRefused(extension)) {
      setNoticeId(extension.id);
    } else {
      activate(extension);
    }
  };
  const groupRef = useRef<HTMLDivElement>(null);
  const pressFromMenu = useEffectEvent(press);
  const pressId = useEffectEvent((extensionId: string) => {
    const extension = extensions.find(({ id }) => id === extensionId);
    if (extension) {
      press(extension);
    }
  });
  useEffect(() => {
    const group = {
      activate: (extension: BrowserExtension) => {
        pressFromMenu(extension);
      },
      activateId: (extensionId: string) => {
        pressId(extensionId);
      },
      element: () => groupRef.current,
      openShield: () => {
        setShieldOpen(true);
      },
    };
    groups.add(group);
    return () => {
      groups.delete(group);
    };
  }, []);
  const fold = rowFold(
    "extensions",
    menuOpen || shieldOpen || notice !== null || buttonMenu !== null,
  );

  return (
    <Popover
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          setNoticeId(null);
        }
      }}
      open={notice !== null}
    >
      <PopoverAnchor asChild>
        <div
          className={cn("flex shrink-0 items-center gap-0.5", fold.className)}
          data-row-fold={fold["data-row-fold"]}
          ref={groupRef}
          // A press on the button of an extension whose desktop app refuses
          // this browser shows the way to connect it, ahead of the button's
          // own listener, which would hand it to the extension.
          onClickCapture={(event) => {
            const target = event.nativeEvent.composedPath()[0];
            const extension =
              target instanceof HTMLElement && !passing.current.has(target.id)
                ? refused.find((candidate) => candidate.id === target.id)
                : undefined;
            if (!extension) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            setNoticeId(extension.id);
          }}
          // The buttons live in the list's shadow root, which stops a
          // right-click on its own; this runs first and takes it for the
          // button's menu.
          onContextMenuCapture={(event) => {
            const target = event.nativeEvent.composedPath()[0];
            if (!(target instanceof HTMLElement)) {
              return;
            }
            const extension = extensions.find(
              (candidate) => candidate.id === target.id,
            );
            if (!extension) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            setButtonMenu({ extension, x: event.clientX, y: event.clientY });
          }}
        >
          <AdBlockingButton
            className={cn(!shieldOpen && PINNED_EXTENSIONS_FOLD)}
            onOpenChange={setShieldOpen}
            open={shieldOpen}
            targetId={targetId}
          />
          {/* Its buttons are in a shadow root, out of reach of a drag row's
              `[&_button]` rule, and inherit the row's drag unless the list
              itself takes the pointer. */}
          <browser-action-list
            className={cn(
              "[-webkit-app-region:no-drag]",
              !hasPinned && "hidden",
              PINNED_EXTENSIONS_FOLD,
            )}
            partition={BROWSER_EXTENSIONS_SESSION}
            ref={listRef}
            {...(tabId === undefined ? {} : { tab: tabId })}
          />
          <DropdownMenu
            modal={false}
            onOpenChange={setMenuOpen}
            open={menuOpen}
          >
            <ToolbarTooltip label="Extensions">
              <DropdownMenuTrigger asChild>
                <button
                  ref={puzzleRef}
                  aria-label="Extensions"
                  className={TOOLBAR_ICON_BUTTON_CLASSNAME}
                  type="button"
                >
                  <PuzzlePieceIcon className="size-4" />
                </button>
              </DropdownMenuTrigger>
            </ToolbarTooltip>
            <DropdownMenuContent
              align="end"
              className="w-72"
              // The shield's popover opens once the menu has gone, and keeps
              // the focus the menu would hand back to the puzzle piece, which
              // would close it again.
              onCloseAutoFocus={(event) => {
                if (opensShield.current) {
                  opensShield.current = false;
                  event.preventDefault();
                  setShieldOpen(true);
                }
              }}
            >
              <DropdownMenuLabel>Extensions</DropdownMenuLabel>
              <AdBlockingRow
                onActivate={() => {
                  opensShield.current = true;
                  setMenuOpen(false);
                }}
              />
              {extensions.map((extension) => (
                <ExtensionRow
                  extension={extension}
                  key={extension.id}
                  onActivate={() => {
                    setMenuOpen(false);
                    press(extension);
                  }}
                />
              ))}
              <DropdownMenuSeparator />
              <ManageItems />
            </DropdownMenuContent>
          </DropdownMenu>
          {isPanelShown && targetId && (
            <ToolbarTooltip label="Close Side Panel">
              <button
                aria-label="Close Side Panel"
                className={TOOLBAR_ICON_BUTTON_CLASSNAME}
                onClick={() => {
                  closeExtensionSidePanel(targetId);
                }}
                type="button"
              >
                <CloseSidePanelIcon className="size-4" />
              </button>
            </ToolbarTooltip>
          )}
          <DropdownMenu
            modal={false}
            onOpenChange={(open) => {
              if (!open) {
                setButtonMenu(null);
              }
            }}
            open={buttonMenu !== null}
          >
            <DropdownMenuTrigger asChild>
              <span className="fixed size-0" style={pointStyle} />
            </DropdownMenuTrigger>
            {buttonMenu && (
              <DropdownMenuContent align="start" className="w-64">
                <ButtonMenuItems extension={buttonMenu.extension} />
              </DropdownMenuContent>
            )}
          </DropdownMenu>
        </div>
      </PopoverAnchor>
      {notice && (
        <PopoverContent align="end" className="w-[22rem] p-4">
          <ConnectDesktopApp
            extension={notice}
            onDismiss={() => {
              setNoticeId(null);
            }}
            onUseWithoutApp={() => {
              passing.current.add(notice.id);
              setNoticeId(null);
              activate(notice);
            }}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}

/**
 * The extensions group in a row's ⋮ menu, once the row has folded it away:
 * Ad blocking and each extension, a press on which does what it does from
 * the puzzle piece's menu, Close Side Panel while the page's side panel
 * shows, and the ways out. `onPress` takes what a press does, which runs once
 * the menu has gone, so a card it opens keeps its focus.
 */
export function FoldedExtensionsItems({
  onPress,
  row,
  targetId,
}: {
  onPress: (press: () => void) => void;
  /** The row the menu is in, whose group the presses act through. */
  row: Element | null;
  targetId: BrowserTargetId | undefined;
}) {
  // A private window's pages are none of the extensions'.
  const extensions = useBrowserExtensions().filter(
    ({ enabled }) => enabled && !window.api.isPrivate,
  );
  const blocking = useAdBlocking();
  const isPanelShown = useIsExtensionSidePanelShown(targetId);
  const groupOf = () =>
    [...groups].find((group) => {
      const element = group.element();
      return element !== null && row?.contains(element) === true;
    });
  return (
    <>
      <DropdownMenuItem
        onSelect={() => {
          onPress(() => groupOf()?.openShield());
        }}
      >
        <AdBlockingShield className="size-4" isBlocking={blocking.on} />
        Ad blocking
      </DropdownMenuItem>
      {extensions.map((extension) => (
        <DropdownMenuItem
          key={extension.id}
          onSelect={() => {
            onPress(() => groupOf()?.activate(extension));
          }}
        >
          <ExtensionIcon className="size-4" extension={extension} />
          <span className="truncate">{extension.name}</span>
          {isRefused(extension) && (
            <span className="ml-auto size-1.5 shrink-0 rounded-full bg-warning-500" />
          )}
        </DropdownMenuItem>
      ))}
      {isPanelShown && targetId && (
        <DropdownMenuItem
          onSelect={() => {
            closeExtensionSidePanel(targetId);
          }}
        >
          <CloseSidePanelIcon className="size-4" />
          Close Side Panel
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <ManageItems />
    </>
  );
}

/** Ad blocking in the puzzle piece's menu: its name to open the shield's popover, and its pin. */
function AdBlockingRow({ onActivate }: { onActivate: () => void }) {
  const adBlocking = useAdBlocking();
  return (
    <div className="flex items-center gap-1 rounded-sm pl-2 hover:bg-accent">
      <button
        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left text-sm"
        onClick={onActivate}
        type="button"
      >
        <AdBlockingShield className="size-5" isBlocking={adBlocking.on} />
        <span className="truncate">Ad blocking</span>
      </button>
      <PinButton
        onPinnedChange={adBlocking.setPinned}
        pinned={adBlocking.pinned}
      />
      {/* Lines up with the extensions' More buttons below. */}
      <span className="size-7 shrink-0" />
    </div>
  );
}

/** An extension's pin, in the puzzle piece's menu and on the Extensions page: filled while its button is in the bar. */
export function PinButton({
  onPinnedChange,
  pinned,
}: {
  onPinnedChange: (pinned: boolean) => void;
  pinned: boolean;
}) {
  return (
    <ToolbarTooltip label={pinned ? "Unpin" : "Pin"}>
      <Button
        aria-label={pinned ? "Unpin" : "Pin"}
        className="size-7"
        onClick={() => {
          onPinnedChange(!pinned);
        }}
        size="icon-sm"
        variant={pinned ? "ghost" : "ghost-muted"}
      >
        <PushPinIcon className="size-3.5" weight={pinned ? "fill" : "bold"} />
      </Button>
    </ToolbarTooltip>
  );
}

/** An extension in the puzzle piece's menu: its name to open it, its pin, and more. */
function ExtensionRow({
  extension,
  onActivate,
}: {
  extension: BrowserExtension;
  onActivate: () => void;
}) {
  const actions = useExtensionActions();
  const refused = isRefused(extension);
  return (
    <div className="flex items-center gap-1 rounded-sm pl-2 hover:bg-accent">
      <button
        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left text-sm"
        onClick={onActivate}
        type="button"
      >
        <ExtensionIcon className="size-5 shrink-0" extension={extension} />
        <span className="truncate">{extension.name}</span>
        {refused && (
          <span className="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-warning-700 dark:text-warning-300">
            <span className="size-1.5 rounded-full bg-warning-500" />
            Not connected
          </span>
        )}
      </button>
      <PinButton
        onPinnedChange={(pinned) => {
          actions.setPinned(extension, pinned);
        }}
        pinned={extension.pinned}
      />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger
          aria-label="More"
          className="size-7 justify-center p-0 [&>svg:last-child]:hidden"
        >
          <DotsThreeIcon className="size-4" />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <ButtonMenuItems extension={extension} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </div>
  );
}

/**
 * What a right-click on an extension's button offers, as Chrome's does: its
 * name to its store page, the items the extension put there
 * (`chrome.contextMenus` for `action`), Options for one that has an options page, pin or
 * unpin, turn off (or on, for one an app page shows while it is off),
 * Remove, and Manage Extensions.
 */
export function ButtonMenuItems({
  extension,
}: {
  extension: BrowserExtension;
}) {
  const actions = useExtensionActions();
  return (
    <>
      <DropdownMenuItem
        onSelect={() => {
          actions.openStorePage(extension);
        }}
      >
        <ExtensionIcon className="size-4" extension={extension} />
        <span className="truncate">{extension.name}</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <ExtensionOwnItems extension={extension} />
      {extension.optionsPage && (
        <DropdownMenuItem
          onSelect={() => {
            actions.openOptions(extension);
          }}
        >
          <GearIcon className="size-4" />
          Options
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onSelect={() => {
          actions.setPinned(extension, !extension.pinned);
        }}
      >
        {extension.pinned ? (
          <PushPinSlashIcon className="size-4" />
        ) : (
          <PushPinIcon className="size-4" />
        )}
        {extension.pinned ? "Unpin" : "Pin"}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          actions.setEnabled(extension, !extension.enabled);
        }}
      >
        <PowerIcon className="size-4" />
        {extension.enabled ? "Turn off" : "Turn on"}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          actions.remove(extension);
        }}
        variant="destructive"
      >
        <TrashIcon className="size-4" />
        Remove from {APP_NAME}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <ManageItems />
    </>
  );
}

/** The items an extension put in its button's menu, read as the menu opens, with a rule under them. */
function ExtensionOwnItems({ extension }: { extension: BrowserExtension }) {
  const { data: items = [] } = useQuery(
    rpcClient.browserExtensions.actionMenu.queryOptions({
      input: { id: extension.id },
    }),
  );
  const { mutate: choose } = useMutation(
    rpcClient.browserExtensions.chooseActionMenuItem.mutationOptions(),
  );
  if (items.length === 0) {
    return null;
  }
  const draw = (level: ExtensionMenuItem[], at: number[]) =>
    level.map((item, index) => {
      const path = [...at, index];
      const key = path.join(".");
      if (item.kind === "separator") {
        return <DropdownMenuSeparator key={key} />;
      }
      if (item.kind === "submenu") {
        return (
          <DropdownMenuSub key={key}>
            <DropdownMenuSubTrigger disabled={!item.enabled}>
              {item.label}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {draw(item.children, path)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        );
      }
      const onSelect = () => {
        choose({ id: extension.id, path });
      };
      return item.kind === "checkbox" ? (
        <DropdownMenuCheckboxItem
          checked={item.checked}
          disabled={!item.enabled}
          key={key}
          onSelect={onSelect}
        >
          {item.label}
        </DropdownMenuCheckboxItem>
      ) : (
        <DropdownMenuItem
          disabled={!item.enabled}
          key={key}
          onSelect={onSelect}
        >
          {item.label}
        </DropdownMenuItem>
      );
    });
  return (
    <>
      {draw(items, [])}
      <DropdownMenuSeparator />
    </>
  );
}

/** The ways out of the extension menus: the Extensions page and the store. */
export function ManageItems() {
  const actions = useExtensionActions();
  return (
    <>
      <DropdownMenuItem
        onSelect={() => {
          actions.manage();
        }}
      >
        <SlidersHorizontalIcon className="size-4" />
        Manage Extensions
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          actions.openStore();
        }}
      >
        <StorefrontIcon className="size-4" />
        Chrome Web Store
      </DropdownMenuItem>
    </>
  );
}
