import { openSettings } from "@/client/atoms/settings-modal";
import {
  requestCapture,
  useCaptures,
} from "@/client/components/captures/capture-store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Popover, PopoverAnchor } from "@/client/components/ui/popover";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { SHORTCUTS } from "@/shared/shortcuts";
import { BugIcon } from "@phosphor-icons/react/Bug";
import { CameraIcon } from "@phosphor-icons/react/Camera";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { HardDrivesIcon } from "@phosphor-icons/react/HardDrives";
import { ImagesIcon } from "@phosphor-icons/react/Images";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { WrenchIcon } from "@phosphor-icons/react/Wrench";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { CapturesPanel } from "./captures-panel";
import { ErrorsPanel } from "./developer-errors";
import { StripPopover } from "./strip-popover";
import { useBuildFacts } from "./use-build-facts";

/**
 * What a developer reaches for, from the build's version: the errors the app
 * has captured, the API server where it isn't production, the debug pages,
 * the developer tools and the window's captures. The errors and the captures
 * open over the same button.
 */
export function DeveloperMenu({
  children,
  onOpenDebugPages,
  sideOffset,
}: {
  /** The button that opens it. */
  children: ReactNode;
  onOpenDebugPages: () => void;
  /** How far over the button it opens, in pixels, to clear what sits above. */
  sideOffset?: number;
}) {
  const [panel, setPanel] = useState<"captures" | "errors">();
  const { data: errors } = useQuery(
    rpcClient.utils.live.exceptions.experimental_liveOptions({}),
  );
  const { otherApi, rows } = useBuildFacts();
  const { mutate: toggleDevTools } = useMutation(
    rpcClient.debug.toggleDevTools.mutationOptions(),
  );
  const { mutate: setDeveloperMode } = useMutation(
    rpcClient.preferences.setDeveloperMode.mutationOptions(),
  );
  const errorCount = errors?.total ?? 0;
  const errorsLabel = `${errorCount} ${errorCount === 1 ? "Error" : "Errors"}`;

  return (
    <Popover
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setPanel(undefined);
        }
      }}
      open={panel === "captures" || (panel === "errors" && errorCount > 0)}
    >
      <DropdownMenu>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          align="start"
          className="w-60"
          side="top"
          sideOffset={sideOffset}
        >
          {errorCount > 0 && (
            <DropdownMenuItem
              onSelect={() => {
                setPanel("errors");
              }}
            >
              <WarningCircleIcon />
              {errorsLabel}
            </DropdownMenuItem>
          )}
          {otherApi !== undefined && (
            <DropdownMenuItem
              onSelect={() => {
                openSettings({ setting: "api-server", tab: "Developer" });
              }}
            >
              <HardDrivesIcon />
              API Server
              <DropdownMenuShortcut>{otherApi}</DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {(errorCount > 0 || otherApi !== undefined) && (
            <DropdownMenuSeparator />
          )}
          <DropdownMenuItem onSelect={onOpenDebugPages}>
            <BugIcon />
            Debug Pages
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              toggleDevTools();
            }}
          >
            <CodeIcon />
            Developer Tools
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              requestCapture();
            }}
          >
            <CameraIcon />
            Capture Window
            <DropdownMenuShortcut>
              {formatAcceleratorText(SHORTCUTS.captureWindow.accelerator)}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <CapturesItem
            onSelect={() => {
              setPanel("captures");
            }}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              void navigator.clipboard
                .writeText(
                  rows.map(([key, value]) => `${key}: ${value}`).join("\n"),
                )
                .then(() => toast.success("Copied the build details"));
            }}
          >
            <CopyIcon />
            Copy Build Details
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setDeveloperMode({ enabled: false });
            }}
          >
            <WrenchIcon />
            Turn Off Developer Mode
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {panel === "errors" ? (
        <StripPopover
          align="start"
          sideOffset={sideOffset}
          className="flex h-105 w-190 font-sans"
          style={{ maxWidth: "90vw" }}
        >
          <ErrorsPanel
            label={errorsLabel.toLowerCase()}
            onViewLog={() => {
              setPanel(undefined);
              openSettings({
                diagnosticLog: true,
                setting: "diagnostic-log",
                tab: "About",
              });
            }}
            version={errors?.version ?? 0}
          />
        </StripPopover>
      ) : (
        <StripPopover
          align="start"
          className="w-[34rem]"
          sideOffset={sideOffset}
        >
          <CapturesPanel
            onClose={() => {
              setPanel(undefined);
            }}
          />
        </StripPopover>
      )}
    </Popover>
  );
}

/** A row of its own, so the captures are read only once the menu opens. */
function CapturesItem({ onSelect }: { onSelect: () => void }) {
  const captures = useCaptures();
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <ImagesIcon />
      Captures
      <DropdownMenuShortcut>{captures.length}</DropdownMenuShortcut>
    </DropdownMenuItem>
  );
}
