import { displayLocale } from "@/client/lib/display-locale";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useRelativeTime } from "@/client/hooks/use-relative-time";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
} from "@instrument-org/workspace/client";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react/ArrowsClockwise";
import { CloudIcon } from "@phosphor-icons/react/Cloud";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { PauseCircleIcon } from "@phosphor-icons/react/PauseCircle";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

const recordsSync = () =>
  rpcClient.workspace.storage.live.recordsSync.experimental_liveOptions();

type Sync = NonNullable<
  Awaited<ReturnType<NonNullable<ReturnType<typeof recordsSync>["queryFn"]>>>
>;

/** The services whose own apps write the files, which macOS then marks nothing of. */
const UNMARKED_BY_MACOS = new Set<CloudService>([
  "nextcloud",
  "owncloud",
  "syncthing",
]);

/**
 * Whether the app can tell that the sync service has files it hasn't brought
 * to this computer yet: only macOS marks one, and only for a service that
 * goes through it, so anywhere else a folder in the middle of a sync reads
 * the same as one that is all here.
 */
function knowsWhatIsMissing(service: CloudService): boolean {
  return isMacOS() && !UNMARKED_BY_MACOS.has(service);
}

/**
 * How this computer's copy of the workspace's chats and settings stands
 * against the Instrument folder, as one line at the foot of the folder's
 * card, the same height in every state, with the counts behind Details.
 * Shown only for a folder a cloud service syncs, since only then is there
 * another computer to sync with.
 */
export function FolderSync({ service }: { service: CloudService }) {
  const { data: sync } = useQuery(recordsSync());
  if (!sync) {
    return null;
  }
  const name = service === "other" ? undefined : CLOUD_SERVICE_NAMES[service];
  return (
    <div
      className="flex h-11 items-center gap-2.5 bg-foreground/[0.025] pr-2 pl-4 text-[13px]"
      {...settingAnchor("sync")}
    >
      <SyncLine name={name} service={service} sync={sync} />
      <span className="flex-1" />
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost-muted">
            Details
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-85 p-0">
          <SyncDetails name={name} service={service} sync={sync} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function SyncLine({
  name,
  service,
  sync,
}: {
  name?: string;
  service: CloudService;
  sync: Sync;
}) {
  if (sync.folderMissing) {
    return (
      <Status
        icon={<PauseCircleIcon className="size-4 text-warning-500" />}
        title="Paused"
      />
    );
  }
  if (sync.heldUp) {
    return (
      <Status
        icon={<PauseCircleIcon className="size-4 text-warning-500" />}
        title="Paused"
      >
        {name ? `${name} isn’t responding` : "The folder isn’t responding"}
      </Status>
    );
  }
  if (!sync.lookedOnce) {
    return <Status icon={<SyncingIcon />} title="Checking for changes…" />;
  }
  if (sync.arriving.length > 0) {
    const total = Math.max(sync.arrivingTotal, sync.arriving.length);
    const done = total - sync.arriving.length;
    return (
      <>
        <Status
          icon={<SyncingIcon />}
          title={`Syncing chats · ${done} of ${total}`}
        />
        <span className="h-1.5 w-40 shrink overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </span>
      </>
    );
  }
  if (sync.failed.length > 0) {
    return (
      <Status
        icon={<WarningCircleIcon className="size-4 text-destructive" />}
        title={`${countOf(sync.failed.length, "chat")} couldn’t sync`}
      >
        {sync.syncedAt !== undefined && <LastSynced at={sync.syncedAt} />}
      </Status>
    );
  }
  if (sync.downloads > 0 || sync.toSend > 0) {
    return <Status icon={<SyncingIcon />} title="Syncing…" />;
  }
  if (!knowsWhatIsMissing(service)) {
    return (
      <Status
        icon={<CloudIcon className="size-4 text-muted-foreground" />}
        title={`Syncs with ${name ?? "a cloud service"}`}
      />
    );
  }
  return (
    <Status
      icon={
        <CheckCircleIcon
          className="size-4 text-success-700 dark:text-success-300"
          weight="fill"
        />
      }
      title="Up to date"
    >
      {sync.syncedAt === undefined ? (
        name && `Synced with ${name}`
      ) : (
        <LastSynced at={sync.syncedAt} name={name} />
      )}
    </Status>
  );
}

function Status({
  children,
  icon,
  title,
}: {
  children?: ReactNode;
  icon: ReactNode;
  title: string;
}) {
  return (
    <>
      <span className="shrink-0">{icon}</span>
      <span className="shrink-0">{title}</span>
      {children && (
        <span className="min-w-0 truncate text-muted-foreground">
          · {children}
        </span>
      )}
    </>
  );
}

function SyncingIcon() {
  return <ArrowsClockwiseIcon className="size-4 text-primary" />;
}

/** When this computer last synced, and with which service where the folder is in one's. */
function LastSynced({ at, name }: { at: number; name?: string }) {
  const when = useRelativeTime(new Date(at));
  return name ? `Synced with ${name} ${when}` : `Last synced ${when}`;
}

function SyncDetails({
  name,
  service,
  sync,
}: {
  name?: string;
  service: CloudService;
  sync: Sync;
}) {
  const total = Math.max(sync.arrivingTotal, sync.arriving.length);
  return (
    <div className="text-sm">
      {sync.failed.length > 0 && (
        <ul className="divide-y border-b">
          {sync.failed.map((each) => (
            <li className="px-3 py-2" key={each.chat}>
              <div className="truncate">{each.title ?? each.chat}</div>
              <div className="truncate text-xs text-muted-foreground">
                {each.error}
              </div>
            </li>
          ))}
        </ul>
      )}
      <dl>
        {(sync.arriving.length > 0 || knowsWhatIsMissing(service)) && (
          <DetailRow
            label="Chats"
            value={
              sync.arriving.length > 0
                ? `${(total - sync.arriving.length).toLocaleString(displayLocale)} of ${total.toLocaleString(displayLocale)} synced`
                : "All synced"
            }
          />
        )}
        {(sync.downloads > 0 || knowsWhatIsMissing(service)) && (
          <DetailRow
            label={name ? `Files in ${name}` : "Files in the cloud"}
            value={
              sync.downloads > 0
                ? `${sync.downloads} downloading`
                : "All downloaded"
            }
          />
        )}
        <DetailRow
          label="Changes from this computer"
          value={sync.toSend > 0 ? `${sync.toSend} waiting` : "All uploaded"}
        />
      </dl>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-9 items-center justify-between gap-4 px-3">
      <dt>{label}</dt>
      <dd className="text-muted-foreground tabular-nums">{value}</dd>
    </div>
  );
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
