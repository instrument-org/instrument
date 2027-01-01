import {
  EntryIcon,
  MakerMark,
} from "@/client/components/activity/activity-icons";
import {
  type IconsByName,
  useHistoryWords,
} from "@/client/components/activity/icons-by-name";
import {
  RequestDetail,
  RequestRows,
  turnDuration,
  useModelName,
} from "@/client/components/activity/activity-requests";
import {
  actionText,
  pathKindOfAction,
  placeOf,
  type ListedAction,
  type TimelineEntry,
  turnParts,
  turnPlaceOf,
} from "@/shared/activity-timeline";
import { CopyButton } from "@/client/components/copy-button";
import { FolderTrail } from "@/client/components/folder-trail";
import { Button } from "@/client/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import {
  InfoFrame,
  InfoRow,
  PathInfo,
} from "@/client/components/window/file-info";
import { folderOf } from "@/shared/window/host-path";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { displayLocale } from "@/client/lib/display-locale";
import { type OpenTarget } from "@/shared/open-target";
import { showInFolder, showInFolderLabel } from "@/client/lib/show-in-files";
import { commandKeyHeld } from "@/client/lib/utils";
import { shownName, APP_NAME } from "@instrument-org/shared";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { XIcon } from "@phosphor-icons/react/X";
import { type ReactNode, useState } from "react";

const dayFormat = new Intl.DateTimeFormat(displayLocale, {
  day: "numeric",
  month: "short",
  weekday: "short",
});
const timeFormat = new Intl.DateTimeFormat(displayLocale, {
  hour: "numeric",
  minute: "2-digit",
});

/** When something happened, as a person says it: today at 2:38 PM, or the day's date and time. */
function whenOf(at: number, now = new Date()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day =
    at >= today.getTime()
      ? "Today"
      : at >= yesterday.getTime()
        ? "Yesterday"
        : dayFormat.format(at);
  return `${day} at ${timeFormat.format(at)}`;
}

/** What the open button says for a row, by where it goes. */
function openLabel(action: ListedAction | undefined) {
  switch (action?.kind) {
    case "setting": {
      return "Show in Settings";
    }
    case "update": {
      return "What’s New";
    }
    case "app": {
      return "Open Apps";
    }
    case "account": {
      return "Show in Settings";
    }
    case "permission": {
      return action.id === undefined ? "Show in Settings" : "Open";
    }
    case undefined:
    case "capped":
    case "change":
    case "chat":
    case "copy":
    case "download":
    case "edit":
    case "error":
    case "file":
    case "folder":
    case "move":
    case "new-folder":
    case "open-with":
    case "page":
    case "put-back":
    case "rename":
    case "trash": {
      return "Open";
    }
  }
}

/** The file a row is about, which Show in Files shows. */
function fileOf(action: ListedAction): string | undefined {
  switch (action.kind) {
    case "file":
    case "open-with":
    case "edit":
    case "download": {
      return action.path;
    }
    case "rename": {
      return action.to;
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "chat":
    case "copy":
    case "error":
    case "folder":
    case "move":
    case "new-folder":
    case "page":
    case "permission":
    case "put-back":
    case "setting":
    case "trash":
    case "update": {
      return undefined;
    }
  }
}

/**
 * The details of the row picked, over the list, drawn the way Files' Info
 * card is: a file's picture large, a header with its mark, name and kind,
 * then a row per fact. A file or folder shows Files' own Info about it;
 * everything else shows what Activity knows, and what was done with it
 * and when is one more row. Its bar puts the way to open it first, and
 * Remove and Close at its end. An AI row lists its requests, each opening what was recorded
 * about it, rather than what was said, which is the chat's to show.
 */
export function ActivityDetails({
  entry,
  iconsByName,
  onClose,
  onRemove,
}: {
  entry: TimelineEntry;
  iconsByName: IconsByName;
  onClose: () => void;
  /** Absent for a row that stays, a permission answered. */
  onRemove?: () => void;
}) {
  const [request, setRequest] = useState<null | string>(null);
  const action = entry.kind === "action" ? entry.action : undefined;
  const target =
    entry.kind === "turn" ? turnPlaceOf(entry.turn) : placeOf(entry.action);
  const filePath = action ? fileOf(action) : undefined;
  return (
    <aside
      aria-label="Details"
      className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border p-2">
        {request === null ? (
          <>
            <OpenButton label={openLabel(action)} target={target} />
            {filePath ? (
              <Button
                onClick={() => {
                  void showInFolder(filePath, { kind: "file" });
                }}
                size="sm"
                variant="ghost"
              >
                {showInFolderLabel()}
              </Button>
            ) : null}
          </>
        ) : (
          <Button
            className="gap-2.5 px-2.5"
            onClick={() => {
              setRequest(null);
            }}
            size="sm"
            variant="ghost"
          >
            <span className="grid size-4 place-items-center">
              <CaretLeftIcon className="size-3.5" />
            </span>
            Back
          </Button>
        )}
        <span className="flex-1" />
        {onRemove ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Remove from History"
                onClick={onRemove}
                size="icon-sm"
                variant="ghost"
              >
                <TrashIcon className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Remove from History</TooltipContent>
          </Tooltip>
        ) : null}
        <Button
          aria-label="Close"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon className="size-4" />
        </Button>
      </div>
      {/* Block flow, so Files' Info rows keep their height rather than
        shrinking to fit the card. */}
      <div className="min-h-0 flex-1 overflow-y-auto scroll-fade-y">
        {request !== null ? (
          <div className="p-4">
            <RequestDetail id={request} />
          </div>
        ) : entry.kind === "turn" ? (
          <TurnDetails
            entry={entry}
            iconsByName={iconsByName}
            onOpenRequest={setRequest}
          />
        ) : (
          <ActionDetails
            action={entry.action}
            at={entry.at}
            iconsByName={iconsByName}
          />
        )}
      </div>
    </aside>
  );
}

/** Open, where the row's place opens; a Cmd-click opens it in a tab of its own. */
function OpenButton({
  label,
  target,
}: {
  label: string;
  target: OpenTarget | undefined;
}) {
  const gesturesFor = useGesturesFor();
  const gestures = target ? gesturesFor(target) : undefined;
  if (!gestures?.primary) {
    return null;
  }
  return (
    <Button
      onClick={(event) => {
        if (commandKeyHeld(event)) {
          gestures.separate?.run();
        } else {
          gestures.primary?.run();
        }
      }}
      size="sm"
      variant="default"
    >
      {label}
    </Button>
  );
}

/** A folder's place as Files names it, whole. */
function FolderFact({ label, path }: { label: string; path: string }) {
  return (
    <InfoRow label={label}>
      <FolderTrail path={path} wrap />
    </InfoRow>
  );
}

/** A page's address in full, to read and copy. */
function AddressFact({
  label = "Address",
  url,
}: {
  label?: string;
  url: string;
}) {
  return (
    <InfoRow label={label}>
      <span className="flex items-start gap-1">
        <span className="min-w-0 flex-1 break-all">{url}</span>
        <CopyButton
          className="-mt-0.5 shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          label="Copy address"
          onCopy={() => navigator.clipboard.writeText(url)}
          tooltip="Copy address"
        />
      </span>
    </InfoRow>
  );
}

/** A section under the facts, with its own small head. */
function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="border-t border-border px-3 py-2">
      <div className="py-1 text-xs font-medium text-muted-foreground">
        {title}
      </div>
      {children}
    </div>
  );
}

/**
 * What was done and when, as one more row of the facts: inside a header's
 * own rows, or under Files' Info for a file or folder, as if it were one
 * of its rows.
 */
function WhenRow({
  at,
  did,
  under = false,
}: {
  at: number;
  did: string;
  under?: boolean;
}) {
  const row = <InfoRow label={did}>{whenOf(at)}</InfoRow>;
  return under ? <dl className="-mt-2 px-3 pb-2">{row}</dl> : row;
}

/** A row that is not a file or folder, under a header of its own mark, name and what it was. */
function OwnInfo({
  children,
  entry,
  iconsByName,
  sub,
  title,
}: {
  children?: ReactNode;
  entry: TimelineEntry;
  iconsByName: IconsByName;
  sub: string;
  title: string;
}) {
  return (
    <InfoFrame
      name={title}
      picture={<EntryIcon entry={entry} iconsByName={iconsByName} size="lg" />}
      sub={sub}
    >
      {children}
    </InfoFrame>
  );
}

/** What one of the person's own rows names, where it is, and what else is known about it. */
function ActionDetails({
  action,
  at,
  iconsByName,
}: {
  action: ListedAction;
  at: number;
  iconsByName: IconsByName;
}) {
  const words = useHistoryWords();
  const text = actionText(action, words);
  const entry: TimelineEntry = { action, at, id: "", kind: "action" };
  const own = (sub: string, rows: ReactNode, did: string) => (
    <OwnInfo
      entry={entry}
      iconsByName={iconsByName}
      sub={sub}
      title={text.title}
    >
      {rows}
      <WhenRow at={at} did={did} />
    </OwnInfo>
  );
  switch (action.kind) {
    case "file":
    case "open-with":
    case "edit": {
      return (
        <>
          <PathInfo hostPath={action.path} kind="file" />
          <WhenRow at={at} did={text.context || "Opened"} under />
        </>
      );
    }
    case "download": {
      return (
        <>
          <PathInfo hostPath={action.path} kind="file" />
          <dl className="-mt-2 px-3 pb-2">
            {action.url ? <AddressFact label="From" url={action.url} /> : null}
            <InfoRow label="Downloaded">{whenOf(at)}</InfoRow>
          </dl>
        </>
      );
    }
    case "rename": {
      return (
        <>
          <PathInfo hostPath={action.to} kind={pathKindOfAction(action)} />
          <dl className="-mt-2 px-3 pb-2">
            <InfoRow label="Was">{shownName(action.from)}</InfoRow>
            <InfoRow label="Renamed">{whenOf(at)}</InfoRow>
          </dl>
        </>
      );
    }
    case "folder":
    case "new-folder": {
      return (
        <>
          <PathInfo hostPath={action.path} kind="folder" />
          <WhenRow
            at={at}
            did={action.kind === "folder" ? "Opened" : "Made"}
            under
          />
        </>
      );
    }
    case "move":
    case "copy": {
      return own(
        text.context,
        <>
          <InfoRow label="Files">
            {action.names.map(shownName).join(", ")}
          </InfoRow>
          <FolderFact label="From" path={action.from} />
          <FolderFact label="To" path={action.to} />
        </>,
        action.kind === "move" ? "Moved" : "Copied",
      );
    }
    case "trash": {
      const first = action.paths[0];
      return own(
        text.context,
        <>
          <InfoRow label="Files">
            {action.paths.map(shownName).join(", ")}
          </InfoRow>
          {first === undefined ? null : (
            <FolderFact label="From" path={folderOf(first)} />
          )}
        </>,
        "Moved",
      );
    }
    case "page": {
      return (
        <>{own(text.context, <AddressFact url={action.url} />, "Visited")}</>
      );
    }
    case "permission": {
      return own(
        "Permission",
        <>
          <InfoRow label="Chat">
            {action.id === undefined ? "Every chat" : action.title}
          </InfoRow>
          {action.path !== undefined ? (
            <FolderFact label="Folder" path={action.path} />
          ) : action.app !== undefined ? (
            <InfoRow label="App">{action.app}</InfoRow>
          ) : null}
          <InfoRow label={action.id === undefined ? "Rule" : "Answer"}>
            {text.context}
          </InfoRow>
        </>,
        action.id === undefined ? "Changed" : "Answered",
      );
    }
    case "error": {
      return own(action.where ? `In ${action.where}` : "Error", null, "Shown");
    }
    case "update": {
      return own(
        "Update",
        <>
          <InfoRow label="From">{action.from}</InfoRow>
          <InfoRow label="To">{action.to}</InfoRow>
        </>,
        "Updated",
      );
    }
    case "setting": {
      return own(
        "Setting",
        <>
          <InfoRow label="Changed to">{action.value}</InfoRow>
          {action.by === "app" ? (
            <InfoRow label="Changed by">{APP_NAME}</InfoRow>
          ) : null}
        </>,
        "Changed",
      );
    }
    case "account": {
      return own("Account", null, text.context);
    }
    case "put-back": {
      const first = action.paths[0];
      return own(
        text.context,
        <>
          <InfoRow label="Files">
            {action.paths.map(shownName).join(", ")}
          </InfoRow>
          {first === undefined ? null : (
            <FolderFact label="To" path={folderOf(first)} />
          )}
        </>,
        "Restored",
      );
    }
    case "change": {
      return own(text.context, null, "Changed");
    }
    case "capped": {
      return own(
        text.context,
        <InfoRow label="Why">
          {action.of === "day"
            ? "Past the daily limit"
            : "Past the limit of 60 a minute"}
        </InfoRow>,
        "Stopped",
      );
    }
    case "chat": {
      return own("Chat", null, "Opened");
    }
    case "app": {
      return own("App", null, text.context);
    }
  }
}

/** What an AI row was: its chat, the model, and its requests, each opening what was recorded about it. */
function TurnDetails({
  entry,
  iconsByName,
  onOpenRequest,
}: {
  entry: Extract<TimelineEntry, { kind: "turn" }>;
  iconsByName: IconsByName;
  onOpenRequest: (id: string) => void;
}) {
  const modelName = useModelName();
  const { turn } = entry;
  const parts = turnParts(turn, modelName);
  const took = turnDuration(turn);
  return (
    <>
      <OwnInfo
        entry={entry}
        iconsByName={iconsByName}
        sub={parts.did ?? "AI usage"}
        title={parts.title}
      >
        {parts.model ? (
          <InfoRow label="Model">
            <span className="flex min-w-0 items-center gap-1.5">
              <MakerMark maker={parts.maker} />
              <span className="truncate">{parts.model}</span>
            </span>
          </InfoRow>
        ) : null}
        <InfoRow label="Requests">{parts.requests}</InfoRow>
        {took ? <InfoRow label="Took">{took}</InfoRow> : null}
        <InfoRow label="When">{whenOf(entry.at)}</InfoRow>
      </OwnInfo>
      <Section title="Requests">
        <RequestRows onOpen={onOpenRequest} turn={turn} />
      </Section>
    </>
  );
}
