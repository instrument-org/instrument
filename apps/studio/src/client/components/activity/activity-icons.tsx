import {
  makerOfTurn,
  type ShownAction,
  type TimelineEntry,
} from "@/client/components/activity/activity-timeline";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import { PageFavicon } from "@/client/components/favicon";
import { ModelMakerIcon } from "@/client/components/model-maker-icon";
import { ScreenMark } from "@/client/components/window/app-chip";
import { nameOf } from "@/client/components/window/host-path";
import { PlaceIcon } from "@/client/components/window/place-icons";
import { cn } from "@/client/lib/utils";
import {
  isScreenName,
  type ScreenName,
  SCREENS,
} from "@/shared/instrument-screens";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowBendDownRightIcon } from "@phosphor-icons/react/ArrowBendDownRight";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/ArrowUUpLeft";
import { BookmarkSimpleIcon } from "@phosphor-icons/react/BookmarkSimple";
import { BrainIcon } from "@phosphor-icons/react/Brain";
import { BroomIcon } from "@phosphor-icons/react/Broom";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { PlugsIcon } from "@phosphor-icons/react/Plugs";
import { PuzzlePieceIcon } from "@phosphor-icons/react/PuzzlePiece";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { StackIcon } from "@phosphor-icons/react/Stack";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { UserCircleIcon } from "@phosphor-icons/react/UserCircle";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";

const GLYPH = "size-4 text-foreground/60";

/** The glyph of a change to one of the app's own things, by the thing. */
const CHANGE_GLYPHS = {
  bookmark: BookmarkSimpleIcon,
  bookmarks: BookmarkSimpleIcon,
  "browsing data": BroomIcon,
  chat: ChatCircleIcon,
  extension: PuzzlePieceIcon,
  folder: FolderSimpleIcon,
  memory: BrainIcon,
  project: FolderSimpleIcon,
  workspace: StackIcon,
} as const satisfies Record<
  Extract<ShownAction, { kind: "change" }>["thing"],
  unknown
>;

/**
 * The mark a row wears: a page's icon, a file's by its kind, a folder's,
 * the chat's for an AI row, and a plain glyph for the rest. Among every other
 * kind of row (`isMixed`), an AI row wears its model's maker's mark, so it
 * does not read as its chat listed again. Several files moved or thrown away
 * together wear the move's or the bin's.
 */
export function EntryIcon({
  className,
  entry,
  favicon,
  isMixed = false,
}: {
  className?: string;
  entry: TimelineEntry;
  /** The icon a page's row announced on its last visit, when one is known. */
  favicon?: string | undefined;
  isMixed?: boolean;
}) {
  if (entry.kind === "turn") {
    const maker = isMixed ? makerOfTurn(entry.turn) : undefined;
    return maker === undefined ? (
      <PlaceIcon className={cn(GLYPH, className)} place="chat" />
    ) : (
      <MakerMark className={cn("size-4", className)} maker={maker} />
    );
  }
  return (
    <ActionIcon action={entry.action} className={className} favicon={favicon} />
  );
}

export function ActionIcon({
  action,
  className,
  favicon,
}: {
  action: ShownAction;
  className?: string;
  /** The icon a page announced on its last visit, when one is known. */
  favicon?: string | undefined;
}) {
  const file = (path: string) => (
    <FileTypeIcon className={cn("size-4", className)} fileName={nameOf(path)} />
  );
  const glyph = cn(GLYPH, className);
  switch (action.kind) {
    case "page": {
      return (
        <PageFavicon
          className={className}
          favicon={favicon}
          hasTooltip={false}
          url={action.url}
        />
      );
    }
    case "file":
    case "open-with":
    case "edit":
    case "download": {
      return file(action.path);
    }
    case "rename": {
      return file(action.to);
    }
    case "folder":
    case "new-folder": {
      return <FileSystemFolderGlyph className={cn("size-4", className)} />;
    }
    case "move":
    case "copy": {
      const [only, ...rest] = action.names;
      if (only !== undefined && rest.length === 0) {
        return file(only);
      }
      return action.kind === "move" ? (
        <ArrowBendDownRightIcon className={glyph} />
      ) : (
        <CopyIcon className={glyph} />
      );
    }
    case "trash": {
      return <TrashIcon className={glyph} />;
    }
    case "chat": {
      return <ChatCircleIcon className={glyph} />;
    }
    case "permission": {
      return <ShieldCheckIcon className={glyph} />;
    }
    case "app": {
      return <PlugsIcon className={glyph} />;
    }
    case "error": {
      return <WarningCircleIcon className={glyph} />;
    }
    case "update": {
      return <ArrowCircleUpIcon className={glyph} />;
    }
    case "setting": {
      return <GearSixIcon className={glyph} />;
    }
    case "account": {
      return <UserCircleIcon className={glyph} />;
    }
    case "put-back": {
      const [only, ...rest] = action.paths;
      return only !== undefined && rest.length === 0 ? (
        file(only)
      ) : (
        <ArrowUUpLeftIcon className={glyph} />
      );
    }
    case "change": {
      const Glyph = CHANGE_GLYPHS[action.thing];
      return <Glyph className={glyph} />;
    }
    case "capped": {
      return <WarningCircleIcon className={glyph} />;
    }
    case "screen": {
      const screen = screenTitled(action.name.split(" › ")[0] ?? "");
      return screen ? (
        <ScreenMark className={glyph} name={screen} />
      ) : (
        <AppWindowIcon className={glyph} />
      );
    }
  }
}

/** The built-in page a screen row names by its title, as "Chats" or the "Settings" of "Settings › General". */
function screenTitled(title: string): ScreenName | undefined {
  return Object.keys(SCREENS)
    .filter(isScreenName)
    .find((name) => SCREENS[name].title === title);
}

/** A model's maker's mark, or nothing for a model no maker is known for. */
export function MakerMark({
  className = "size-3.5",
  maker,
}: {
  className?: string;
  maker: string | undefined;
}) {
  return maker === undefined ? null : (
    <ModelMakerIcon author={maker} className={cn("shrink-0", className)} />
  );
}
