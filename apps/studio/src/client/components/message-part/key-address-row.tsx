import { type AppListItem as ListedApp } from "@instrument-org/workspace/client";
import {
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxIcon,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { Button } from "@/client/components/ui/button";
import { AccountIcon } from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  findApp,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { WindowContext } from "@/client/components/window/context";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  hostsInWords,
  sendKeyRow,
  sendKeyTitle,
  unlistedAddressLine,
} from "@instrument-org/shared/key-address-copy";
import { type ConnectAppResult } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useContext } from "react";

type Row = Extract<ConnectAppResult, { state: "asked" }>;

/** A row asking for an app's saved key to go to further addresses of its service. */
export type AddressRow = Row & { hosts: string[] };

export function isAddressRow(row: Row): row is AddressRow {
  return row.hosts !== undefined;
}

/** What a card calls an app's key: the service's own name for its one key. */
export function keyToSend(
  row: { hosts: string[]; name: string },
  app: ListedApp | undefined,
) {
  const keyName =
    app === undefined || app.type === "web" || app.type === "cli"
      ? undefined
      : app.keyHelp?.keyName;
  return {
    app: row.name,
    hosts: row.hosts,
    keyName: (app?.keys.length ?? 0) > 1 ? "keys" : keyName,
  };
}

/**
 * Where a row asking for an app's key to go further stands: allowed once the
 * key goes to each address, else as the card keeps it. An app with no key
 * left to send has nothing to ask, so its row is over as a skipped one is.
 */
export function addressStatus(
  row: AddressRow,
  app: ListedApp,
  { declined }: { declined: boolean },
): "connected" | "declined" | "open" {
  if (app.keys.length === 0 || app.keys.some((key) => !key.isSaved)) {
    return "declined";
  }
  if (row.hosts.every((host) => app.keyHosts?.includes(host))) {
    return "connected";
  }
  return declined ? "declined" : "open";
}

/**
 * The question of sending an app's saved key to further addresses, with
 * nothing to paste: which key, each address whole, whether the app directory
 * lists it, and Allow. Alone in its card (`box`) it is the box, as an app's
 * own row is.
 */
export function KeyAddressRow({
  box,
  isLit,
  onSkip,
  row,
  status,
}: {
  /** The way out of a card of one, and its line under the title. */
  box?: { notNow: ReactNode; reason: string | undefined } | undefined;
  /** Whether Allow is lit as the next to press. */
  isLit: boolean;
  /** Turns this row alone down. */
  onSkip?: (() => void) | undefined;
  row: AddressRow;
  status: "connected" | "declined" | "open" | "removed";
}) {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const drawn = useAppsBySlug().get(row.slug);
  const askedIn = useContext(WindowContext)?.chatId;
  const app = findApp(apps.data, row.slug);
  const allow = useMutation(
    rpcClient.workspace.apps.allowKeyHosts.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t allow ${hostsInWords(row.hosts)}`, {
          cause: error,
        });
      },
    }),
  );
  const key = keyToSend(row, app);
  const unlisted =
    app === undefined
      ? undefined
      : unlistedAddressLine({
          app: row.name,
          hosts: row.hosts,
          unlisted: row.hosts.filter(
            (host) => !app.credentialHosts?.includes(host),
          ),
        });
  const isOpen = status === "open" && app !== undefined;
  const action = isOpen ? (
    <Button
      disabled={allow.isPending}
      onClick={() => {
        allow.mutate({
          ...(askedIn !== undefined && { chatId: askedIn }),
          hosts: row.hosts,
          origin: app.credentialOrigin,
          slug: row.slug,
        });
      }}
      size="compact"
      variant={isLit ? "brand" : "secondary"}
    >
      Allow
    </Button>
  ) : null;
  const mark = (
    <AccountIcon face={drawn?.face}>
      <AppIcon
        className="size-4.5"
        icon={drawn?.icon}
        name={row.name}
        site={drawn?.site ?? row.site}
        size="sm"
      />
    </AccountIcon>
  );
  if (box) {
    return (
      <>
        <ChatBoxHead
          icon={mark}
          title={<span className="wrap-anywhere">{sendKeyTitle(key)}</span>}
        >
          {box.reason === undefined ? null : (
            <ChatBoxLine>{box.reason}</ChatBoxLine>
          )}
          {isOpen && unlisted !== undefined ? (
            <ChatBoxLine className="mt-1.5 wrap-anywhere">
              {unlisted}
            </ChatBoxLine>
          ) : null}
        </ChatBoxHead>
        <ChatBoxActions>
          {box.notNow}
          {action}
        </ChatBoxActions>
      </>
    );
  }
  const line =
    status === "connected"
      ? "Allowed"
      : status === "declined"
        ? "Skipped"
        : status === "removed"
          ? "This app was removed."
          : unlisted;
  return (
    <div className="flex items-center gap-2.5 py-2.5 @max-md/transcript:flex-wrap">
      <ChatBoxIcon>{mark}</ChatBoxIcon>
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "text-[13px] leading-5 font-medium wrap-anywhere",
            (status === "declined" || status === "removed") &&
              "text-muted-foreground",
          )}
        >
          {sendKeyRow(key)}
        </span>
        {line === undefined ? null : (
          <span className="text-xs leading-4 wrap-anywhere text-muted-foreground">
            {line}
          </span>
        )}
      </div>
      {isOpen ? (
        <div className="flex shrink-0 items-center gap-1.5 @max-md/transcript:ml-auto">
          {onSkip === undefined ? null : (
            <Button onClick={onSkip} size="compact" variant="ghost-muted">
              Skip
            </Button>
          )}
          {action}
        </div>
      ) : null}
    </div>
  );
}
