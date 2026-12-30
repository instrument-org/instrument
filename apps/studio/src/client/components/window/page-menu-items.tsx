import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  ZoomLevelMenu,
  ZoomStepperControl,
} from "@/client/components/zoom-controls";
import { openPageFind } from "@/client/hooks/use-browser-find";
import { getGuest } from "@/client/lib/browser-pool";
import {
  EMULATED_DEVICES,
  emulatedDevicesAtom,
} from "@/client/lib/emulated-devices";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN } from "@/shared/browser";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { steppedZoom } from "@/shared/zoom";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { DeviceMobileIcon } from "@phosphor-icons/react/DeviceMobile";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { MagnifyingGlassPlusIcon } from "@phosphor-icons/react/MagnifyingGlassPlus";
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { useAtom } from "jotai";
import { omit } from "radashi";
import { type ReactNode, useState } from "react";

/**
 * A menu's Zoom row: its icon and name in line with the rows around it, then
 * the stepper of what the menu zooms, drawn at `size="menu"`.
 */
export function ZoomMenuRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-0.5 pr-1 pl-3 text-sm">
      <MagnifyingGlassPlusIcon className="size-4 shrink-0 text-foreground/60" />
      <span className="mr-auto">Zoom</span>
      {children}
    </div>
  );
}

/** A page's zoom in its menu: a stepper, and the level as a menu of its own. */
export function PageZoomStepper({
  onZoom,
  zoom,
}: {
  onZoom: (factor: number) => void;
  zoom: number;
}) {
  const step = (direction: "in" | "out") => {
    onZoom(
      steppedZoom({
        direction,
        factor: zoom,
        max: BROWSER_ZOOM_MAX,
        min: BROWSER_ZOOM_MIN,
      }),
    );
  };
  return (
    <ZoomStepperControl
      canZoomIn={zoom < BROWSER_ZOOM_MAX}
      canZoomOut={zoom > BROWSER_ZOOM_MIN}
      onZoomIn={() => {
        step("in");
      }}
      onZoomOut={() => {
        step("out");
      }}
      readout={
        <ZoomLevelMenu
          max={BROWSER_ZOOM_MAX}
          min={BROWSER_ZOOM_MIN}
          nested
          onSelect={onZoom}
          size="menu"
          zoom={zoom}
        />
      }
      size="menu"
    />
  );
}

/**
 * View As, the device sizes a page can be laid out at, as a submenu, shown
 * disabled where the menu has no page under it.
 */
export function PageViewAsMenu({
  disabled,
  targetId,
}: {
  disabled: boolean;
  targetId: BrowserTargetId | undefined;
}) {
  const [devices, setDevices] = useAtom(emulatedDevicesAtom);
  const device = targetId === undefined ? undefined : devices[targetId];
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled || targetId === undefined}>
        <DeviceMobileIcon className="size-4" />
        View As
        {device && (
          <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
            {device.label}
          </span>
        )}
      </DropdownMenuSubTrigger>
      {targetId !== undefined && (
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup
            onValueChange={(value) => {
              const chosen = EMULATED_DEVICES.find((each) => each.id === value);
              setDevices((current) => {
                const rest = omit(current, [targetId]);
                return chosen ? { ...rest, [targetId]: chosen } : rest;
              });
            }}
            value={device?.id ?? "actual-size"}
          >
            <DropdownMenuRadioItem value="actual-size">
              Actual Size
            </DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {EMULATED_DEVICES.map((each) => (
              <DropdownMenuRadioItem key={each.id} value={each.id}>
                {each.label}
                <span className="ml-auto text-xs text-muted-foreground">
                  {each.width}×{each.height}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      )}
    </DropdownMenuSub>
  );
}

/**
 * What a page's own menu offers that a file's has no word for, for the menu
 * of a page's file drawn as its page: its zoom, Print, Find in Page, View As,
 * Hard Reload and Developer Tools. Mounted while the menu is open.
 */
export function PageMenuItems({ targetId }: { targetId: BrowserTargetId }) {
  const guest = getGuest(targetId);
  const [zoom, setZoom] = useState(() => guest?.zoom() ?? 1);
  const disabled = !guest;
  return (
    <>
      {guest && (
        <ZoomMenuRow>
          <PageZoomStepper
            onZoom={(factor) => {
              guest.setZoom(factor);
              setZoom(factor);
            }}
            zoom={zoom}
          />
        </ZoomMenuRow>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() => {
          getGuest(targetId)?.print();
        }}
      >
        <PrinterIcon className="size-4" />
        Print…
        <DropdownMenuShortcut>
          {formatAcceleratorText(WINDOW_SHORTCUTS.printPage.accelerator)}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() => {
          openPageFind(targetId);
        }}
      >
        <MagnifyingGlassIcon className="size-4" />
        Find in Page
        <DropdownMenuShortcut>
          {formatAcceleratorText(WINDOW_SHORTCUTS.findInPage.accelerator)}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <PageViewAsMenu disabled={disabled} targetId={targetId} />
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() => {
          getGuest(targetId)?.reload({ ignoreCache: true });
        }}
      >
        <ArrowClockwiseIcon className="size-4" />
        Hard Reload
        <DropdownMenuShortcut>
          {formatAcceleratorText(WINDOW_SHORTCUTS.hardReload.accelerator)}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() => {
          getGuest(targetId)?.openDevTools();
        }}
      >
        <TerminalWindowIcon className="size-4" />
        Developer Tools
      </DropdownMenuItem>
    </>
  );
}
