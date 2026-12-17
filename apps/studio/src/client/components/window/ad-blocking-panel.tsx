import { AdBlockingShield } from "@/client/components/icons/ad-blocking-shield";
import { Button } from "@/client/components/ui/button";
import { Switch } from "@/client/components/ui/switch";
import { useRelativeTime } from "@/client/hooks/use-relative-time";
import { getGuest } from "@/client/lib/browser-pool";
import { APP_NAME } from "@instrument-org/shared";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { type ReactNode, useId } from "react";

import { useAdBlocking } from "./ad-blocking";
import { useExtensionActions } from "./browser-extensions";

export function AdBlockingPanel({
  onClose,
  targetId,
}: {
  onClose: () => void;
  targetId: BrowserTargetId | undefined;
}) {
  const blocking = useAdBlocking();
  const actions = useExtensionActions();
  const switchId = useId();
  const page = blocking.pageOf(targetId);
  const site = page?.site || undefined;
  const siteOn = site === undefined || !blocking.offSites.includes(site);
  const reload = () => {
    if (targetId) {
      getGuest(targetId)?.reload();
    }
  };
  // The switch is the site's on a page and the workspace's anywhere else.
  const checked = site ? blocking.on && siteOn : blocking.on;
  return (
    <div className="text-sm">
      <div className="flex items-center gap-3 px-4 pt-3.5 pb-3">
        <AdBlockingShield
          className="size-7 shrink-0"
          isBlocking={checked && !page?.agentOff}
        />
        <label className="min-w-0 flex-1" htmlFor={switchId}>
          <p className="font-medium">Block ads and trackers</p>
          <p className="truncate text-xs text-muted-foreground">
            {site ?? "Every site"}
          </p>
        </label>
        <Switch
          checked={checked}
          disabled={site !== undefined && !blocking.on}
          id={switchId}
          onCheckedChange={(enabled) => {
            if (site) {
              blocking.setOnSite(site, enabled, reload);
            } else {
              blocking.setOn(enabled, reload);
            }
          }}
        />
      </div>
      {site && !blocking.on ? (
        <Notice
          action="Turn on"
          onAction={() => {
            blocking.setOn(true, reload);
          }}
        >
          Ad blocking is off for every site.
        </Notice>
      ) : page?.agentOff && siteOn ? (
        <Notice
          action="Turn back on"
          onAction={() => {
            if (targetId) {
              blocking.turnOnInTab(targetId, reload);
            }
          }}
        >
          {APP_NAME} turned off blocking in this tab.
        </Notice>
      ) : site && !siteOn ? (
        <Notice>Blocking stays on for other sites.</Notice>
      ) : page && page.blocked.length > 0 ? (
        <BlockedHosts hosts={page.blocked} />
      ) : null}
      <div className="px-1.5 pb-1.5">
        <button
          className="flex h-9 w-full cursor-default items-center gap-3 rounded-md px-2.5 text-left hover:bg-foreground/6"
          onClick={() => {
            onClose();
            actions.manage();
          }}
          type="button"
        >
          <GearSixIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">Ad blocking settings</span>
          <CaretRightIcon className="size-3 shrink-0 text-muted-foreground/70" />
        </button>
      </div>
    </div>
  );
}

/** A line about why blocking is off, with the button that turns it back on. */
function Notice({
  action,
  children,
  onAction,
}: {
  action?: string;
  children: ReactNode;
  onAction?: () => void;
}) {
  return (
    <div className="mx-3 mb-1.5 flex items-center gap-4 rounded-lg border border-border px-3 py-2.5 text-[13px]">
      <p className="min-w-0 flex-1 text-muted-foreground">{children}</p>
      {action && (
        <Button
          className="shrink-0 text-[length:inherit]"
          onClick={onAction}
          size="xs"
          variant="default"
        >
          {action}
        </Button>
      )}
    </div>
  );
}

/** The hosts refused on the page, in the order they were, under their count. */
function BlockedHosts({ hosts }: { hosts: string[] }) {
  return (
    <div className="mx-3 mb-1.5 overflow-hidden rounded-lg border border-border">
      <p className="flex items-center justify-between gap-3 px-3 pt-2.5 pb-1 text-xs text-muted-foreground">
        <span>Blocked on this page</span>
        <span className="tabular-nums">{hosts.length}</span>
      </p>
      <ul className="max-h-40 overflow-y-auto scroll-fade-y pb-2">
        {hosts.map((host) => (
          <li className="truncate px-3 py-0.5 text-[13px]" key={host}>
            {host}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ListsUpdated({ at }: { at: number }) {
  return <span>Lists updated {useRelativeTime(new Date(at))}</span>;
}
