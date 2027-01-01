import {
  chatOfTurn,
  makerOfTurn,
  type ShownAction,
  type TimelineEntry,
} from "@/shared/activity-timeline";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import { type IconsByName } from "@/client/components/activity/icons-by-name";
import { AccountIcon } from "@/client/components/window/account-mark";
import {
  AIProviderIcon,
  readsInColor,
} from "@/client/components/ai-provider-icon";
import { PageFavicon } from "@/client/components/favicon";
import { useMacAppIconUrl } from "@/client/components/mac-app-icon";
import { ModelMakerIcon } from "@/client/components/model-maker-icon";
import { ScreenMark } from "@/client/components/window/app-chip";
import { AppIcon } from "@/client/components/window/app-icon";
import { ExtensionIcon } from "@/client/components/window/browser-extensions";
import { ProjectMark } from "@/client/components/window/project-mark";
import { FilePicture } from "@/client/components/window/file-picture";
import { joinHostPath } from "@/shared/window/host-path";
import { ChatGlyph } from "@/client/components/window/chat-glyph";
import { useScreenTheme } from "@/client/lib/favicon-url";
import { cn } from "@/client/lib/utils";
import {
  isScreenName,
  type ScreenName,
  SCREENS,
} from "@/shared/instrument-screens";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownName, type AIProviderType } from "@instrument-org/shared";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowBendDownRightIcon } from "@phosphor-icons/react/ArrowBendDownRight";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/ArrowUUpLeft";
import { BookmarkSimpleIcon } from "@phosphor-icons/react/BookmarkSimple";
import { BrainIcon } from "@phosphor-icons/react/Brain";
import { BroomIcon } from "@phosphor-icons/react/Broom";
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
import { type ReactNode } from "react";

/** The box each size of icon fills: a row of Send feedback's, a row of History's, and the details'. */
const BOX = { lg: "size-7", md: "size-4", sm: "size-3.5" };

type IconSize = keyof typeof BOX;

/** The glyph of a change to one of the app's own things but a chat, whose own is its type icon, by the thing. */
const CHANGE_GLYPHS = {
  bookmark: BookmarkSimpleIcon,
  bookmarks: BookmarkSimpleIcon,
  "browsing data": BroomIcon,
  extension: PuzzlePieceIcon,
  folder: FolderSimpleIcon,
  memory: BrainIcon,
  project: FolderSimpleIcon,
  workspace: StackIcon,
} as const satisfies Record<
  Exclude<Extract<ShownAction, { kind: "change" }>["thing"], "chat">,
  unknown
>;

/**
 * The mark a row wears: the icon of what it names (`ActionIcon`), and the
 * chat's for an AI row. Among every other kind of row (`isMixed`), an AI row wears
 * its model's maker's mark, so it does not read as its chat listed again.
 */
export function EntryIcon({
  entry,
  favicon,
  iconsByName,
  isMixed = false,
  size = "md",
}: {
  entry: TimelineEntry;
  /** The icon a page's row announced on its last visit, when one is known. */
  favicon?: string | undefined;
  iconsByName: IconsByName;
  isMixed?: boolean;
  size?: IconSize;
}) {
  if (entry.kind === "turn") {
    const maker = isMixed ? makerOfTurn(entry.turn) : undefined;
    return maker === undefined ? (
      <ChatGlyph chat={chatOfTurn(entry.turn)} className={glyphClass(size)} />
    ) : (
      <MakerMark className={BOX[size]} maker={maker} />
    );
  }
  return (
    <ActionIcon
      action={entry.action}
      favicon={favicon}
      iconsByName={iconsByName}
      size={size}
    />
  );
}

/** A plain glyph's look at a size. */
function glyphClass(size: IconSize) {
  return cn(BOX[size], "text-foreground/60");
}

/**
 * The icon of what an action names: a page's, a picture file itself while it
 * is still where the action left it, another file's by its kind, a folder's, an app's, an AI provider's, an extension's or a project's own.
 * The log keeps a name and no more, so the last four are looked up by it
 * (`iconsByName`). One with no icon of its own, not found, not in yet or
 * that does not load has the plain glyph of its kind, in the same box.
 * Several files moved or thrown away together wear the move's or the bin's.
 */
export function ActionIcon({
  action,
  favicon,
  iconsByName,
  size = "md",
}: {
  action: ShownAction;
  /** The icon a page announced on its last visit, when one is known. */
  favicon?: string | undefined;
  iconsByName: IconsByName;
  size?: IconSize;
}) {
  const box = BOX[size];
  const file = (path: string) => (
    <FilePicture className={box} hostPath={path} name={shownName(path)} />
  );
  const folder = <FileSystemFolderGlyph className={box} />;
  const glyph = glyphClass(size);
  switch (action.kind) {
    case "page": {
      return (
        <PageFavicon
          className={box}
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
      return action.isFolder ? folder : file(action.to);
    }
    case "folder":
    case "new-folder": {
      return folder;
    }
    case "move":
    case "copy": {
      const [only, ...rest] = action.names;
      if (only !== undefined && rest.length === 0) {
        return file(joinHostPath(action.to, only));
      }
      return action.kind === "move" ? (
        <ArrowBendDownRightIcon className={glyph} />
      ) : (
        <CopyIcon className={glyph} />
      );
    }
    case "trash": {
      const bin = <TrashIcon className={glyph} />;
      const [only, ...rest] = action.paths;
      // The log does not say what was a folder. A name with no extension can
      // be one, and one of no known type would draw as a blank page.
      return only === undefined || rest.length > 0 || !extensionOf(only) ? (
        bin
      ) : (
        <FileTypeIcon
          className={box}
          fileName={shownName(only)}
          unknown={bin}
        />
      );
    }
    case "chat": {
      return <ChatGlyph chat={action.id} className={glyph} />;
    }
    case "permission": {
      const shield = <ShieldCheckIcon className={glyph} />;
      if (action.path !== undefined) {
        return <FileSystemFolderGlyph className={box} />;
      }
      return action.app === undefined ? (
        shield
      ) : (
        <PermittedAppIcon app={action.app} className={box} fallback={shield} />
      );
    }
    case "app": {
      const plugs = <PlugsIcon className={glyph} />;
      const app = iconsByName.appOf(action);
      return app ? (
        <AccountIcon face={app.face}>
          <AppIcon
            className={box}
            fallback={plugs}
            icon={app.icon}
            name={app.name}
            site={app.site}
            size="sm"
          />
        </AccountIcon>
      ) : (
        plugs
      );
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
      const type = iconsByName.providers.get(action.name);
      return type === undefined ? (
        <UserCircleIcon className={glyph} />
      ) : (
        <ProviderMark className={box} type={type} />
      );
    }
    case "put-back": {
      const [only, ...rest] = action.paths;
      if (only !== undefined && rest.length === 0) {
        return action.isFolder ? folder : file(only);
      }
      return <ArrowUUpLeftIcon className={glyph} />;
    }
    case "change": {
      const extension =
        action.thing === "extension"
          ? iconsByName.extensions.get(action.name)
          : undefined;
      if (extension) {
        // The glyph's color too, for the puzzle piece it draws without an icon.
        return <ExtensionIcon className={glyph} extension={extension} />;
      }
      const project =
        action.thing === "project"
          ? iconsByName.projects.get(action.name)
          : undefined;
      if (project) {
        return (
          <ProjectMark
            className={cn(size === "lg" && "size-7 rounded-[7px] text-[17px]")}
            project={project}
            size={size === "sm" ? "sm" : "md"}
          />
        );
      }
      if (action.thing === "chat") {
        return (
          <ChatGlyph
            chat={"id" in action ? action.id : undefined}
            className={glyph}
          />
        );
      }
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

/** A Mac app a chat was allowed or refused, drawn as any other app's icon is. */
function PermittedAppIcon({
  app,
  className,
  fallback,
}: {
  app: string;
  className: string;
  fallback: ReactNode;
}) {
  return (
    <AppIcon
      className={className}
      fallback={fallback}
      icon={useMacAppIconUrl(app)}
      name={app}
      size="sm"
    />
  );
}

/** An AI provider's mark, in its own colors where they read on the page. */
function ProviderMark({
  className,
  type,
}: {
  className: string;
  type: AIProviderType;
}) {
  return (
    <AIProviderIcon
      className={cn("shrink-0", className)}
      colored={readsInColor(type, useScreenTheme())}
      type={type}
    />
  );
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
