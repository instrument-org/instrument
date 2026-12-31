import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useCloseOnWindowBlur } from "@/client/hooks/use-close-on-window-blur";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type GuestLocation } from "@/shared/browser";
import { APP_NAME } from "@instrument-org/shared";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { MapPinIcon } from "@phosphor-icons/react/MapPin";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { SiteSettingRow } from "./page-capture-mark";

/** Every tab's page that asked for the computer's location. */
export function usePageLocations(): readonly GuestLocation[] {
  const { data } = useQuery(
    rpcClient.browser.live.locations.experimental_liveOptions(),
  );
  return data ?? [];
}

/** What a page's site gets of the location from now on. */
export function LocationSetting({ location }: { location: GuestLocation }) {
  const set = useMutation(
    rpcClient.browser.setPageLocationSetting.mutationOptions(),
  );
  return (
    <SiteSettingRow
      Icon={MapPinIcon}
      label="Location"
      onChange={(setting) => {
        set.mutate({ setting, targetId: location.targetId });
      }}
      setting={location.setting}
    />
  );
}

const STATE_LABELS: Record<GuestLocation["state"], string> = {
  allowed: "Using your location",
  asking: "Asking to use your location",
  blocked: "Can’t use your location",
  refused: "Can’t use your location",
  system: "Can’t use your location",
};

/**
 * Where a page stands with the computer's location, at the end of its address
 * field. The first time a site asks after a click of the person's, the ask
 * opens here by itself; later the mark is where they change what the site
 * gets, allow a page that asked with no click, and find the Mac's own switch.
 */
export function PageLocationMark({ targetId }: { targetId: BrowserTargetId }) {
  const [isOpen, setOpen] = useState(false);
  useCloseOnWindowBlur(isOpen, () => {
    setOpen(false);
  });
  const location = usePageLocations().find(
    (page) => page.targetId === targetId,
  );
  const answer = useMutation(
    rpcClient.browser.answerPageLocation.mutationOptions(),
  );
  if (!location) {
    return null;
  }
  const { site, state } = location;
  const isAsking = state === "asking";
  return (
    <Popover
      onOpenChange={(open) => {
        setOpen(open);
        // Putting the ask away is no, for now: the page is refused this
        // time and asks again on its next try.
        if (!open && isAsking) {
          answer.mutate({ answer: "dismiss", targetId });
        }
      }}
      open={isOpen || isAsking}
    >
      <PopoverTrigger
        aria-label={STATE_LABELS[state]}
        className={cn(
          "flex h-5 shrink-0 cursor-default items-center rounded-full px-1.5 hover:bg-foreground/8 data-[state=open]:bg-foreground/8",
          state === "allowed"
            ? "text-brand-700 dark:text-brand-300"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="relative">
          <MapPinIcon className="size-3.5" />
          {state !== "allowed" && !isAsking && (
            <span className="absolute top-1/2 left-1/2 h-px w-4 -translate-1/2 rotate-45 bg-current" />
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-90 p-4 text-sm">
        {isAsking ? (
          <>
            <p className="mb-3 font-medium">Use your location on {site}?</p>
            <div className="flex flex-col gap-1.5">
              {(
                [
                  ["always", "Always allow"],
                  ["once", "Allow this time"],
                  ["never", "Never allow"],
                ] as const
              ).map(([choice, label]) => (
                <Button
                  key={choice}
                  onClick={() => {
                    answer.mutate({ answer: choice, targetId });
                  }}
                  size="sm"
                >
                  {label}
                </Button>
              ))}
            </div>
          </>
        ) : (
          <LocationState
            location={location}
            onDone={() => {
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** What the mark's popover says of the location once nothing is being asked. */
function LocationState({
  location,
  onDone,
}: {
  location: GuestLocation;
  onDone: () => void;
}) {
  const { site, state, targetId } = location;
  const allow = useMutation(
    rpcClient.browser.allowPageLocation.mutationOptions(),
  );
  const reload = useMutation(
    rpcClient.browser.reloadPageForLocation.mutationOptions(),
  );
  const settings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  const reloadButton = (
    <Button
      onClick={() => {
        reload.mutate({ targetId });
        onDone();
      }}
      size="sm"
    >
      Reload
    </Button>
  );
  if (state === "system") {
    return (
      <>
        <p className="font-medium">{APP_NAME} can’t use your location.</p>
        <p className="mt-1 text-muted-foreground">
          {/* oxlint-disable-next-line studio/no-os-words -- only macOS reports a refusal here */}
          Turn it on in System Settings, then reload the page.
        </p>
        <div className="mt-3 flex justify-end gap-2">
          {reloadButton}
          <Button
            onClick={() => {
              settings.mutate({ pane: "LocationServices" });
              onDone();
            }}
            size="sm"
          >
            {/* oxlint-disable-next-line studio/no-os-words -- only macOS reports a refusal here */}
            Open System Settings
          </Button>
        </div>
      </>
    );
  }
  if (state === "refused") {
    return (
      <>
        <p className="font-medium">{site} asked to use your location.</p>
        <div className="mt-3 flex justify-end">
          <Button
            disabled={allow.isPending}
            onClick={() => {
              allow.mutate({ targetId });
              onDone();
            }}
            size="sm"
          >
            Allow
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <p className="font-medium">
        {state === "blocked"
          ? `${site} can’t use your location.`
          : `${site} is using your location.`}
      </p>
      <div className="mt-3">
        <LocationSetting location={location} />
      </div>
      {state === "blocked" && (
        <div className="mt-3 flex justify-end">{reloadButton}</div>
      )}
    </>
  );
}
