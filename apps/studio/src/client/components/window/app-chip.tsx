import { shownName } from "@instrument-org/shared";
import { GenericAppIcon } from "@/client/components/icons/generic-app-icon";
import { targetOfAddress } from "@/shared/bookmark-address";
import { PageFavicon } from "@/client/components/favicon";
import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { SETTINGS_TAB_ICONS } from "@/client/components/settings/settings-tab-icons";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { cn } from "@/client/lib/utils";
import {
  isScreenName,
  type ScreenName,
  SCREENS,
  screenOfHref,
} from "@/shared/instrument-screens";
import { BookmarksIcon } from "@phosphor-icons/react/Bookmarks";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { KeyboardIcon } from "@phosphor-icons/react/Keyboard";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { ChatsCircleIcon } from "@phosphor-icons/react/ChatsCircle";
import { NewspaperClippingIcon } from "@phosphor-icons/react/NewspaperClipping";
import { PuzzlePieceIcon } from "@phosphor-icons/react/PuzzlePiece";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { ShapesIcon } from "@phosphor-icons/react/Shapes";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { type ComponentProps, type ComponentType, type ReactNode } from "react";

import { AppIcon, SignInBadge } from "./app-icon";
import { ChatGlyph } from "./chat-glyph";
import { FileMark } from "./file-mark";
import { FolderMark } from "./folder-mark";
import { chatOfHref, matchScreen } from "@/shared/window/window-href";

/**
 * The app's own built-in apps, as the address field's chip names them: Chat,
 * Files, and every built-in page by its name in `SCREENS`.
 */
export type BuiltInApp = "chat" | "files" | (string & {});

type Glyph = ComponentType<{ className?: string }>;

/**
 * Each built-in page's mark, by its name in `SCREENS`: what its tab, its
 * chip and a row or bookmark of it wear.
 */
const SCREEN_MARKS: Record<ScreenName, Glyph> = {
  about: InfoIcon,
  activity: ClockCounterClockwiseIcon,
  apps: ShapesIcon,
  chats: ChatsCircleIcon,
  bookmarks: BookmarksIcon,
  browser: GlobeIcon,
  extensions: PuzzlePieceIcon,
  files: FolderSimpleIcon,
  help: QuestionIcon,
  projects: CardsThreeIcon,
  "release-notes": NewspaperClippingIcon,
  scheduled: ClockIcon,
  settings: GearSixIcon,
  shortcuts: KeyboardIcon,
};

/** A built-in page's mark alone, in the ink of whatever it stands in. */
export function ScreenMark({
  className,
  name,
}: {
  className?: string;
  name: ScreenName;
}) {
  const Mark = SCREEN_MARKS[name];
  return <Mark className={className} />;
}

/**
 * Where a built-in app's chip goes: the app's index, which every place in it
 * is under. Files' is the folder browser at its start; Chat has no page, its
 * chats being in the side panel.
 */
export function appIndexHref(app: BuiltInApp): string | undefined {
  if (!isScreenName(app)) {
    return undefined;
  }
  const screen = SCREENS[app];
  return "href" in screen ? screen.href : undefined;
}

/** What a built-in app is called on its chip. */
export function appName(app: BuiltInApp): string {
  if (app === "chat") {
    return "Chats";
  }
  if (app === "files") {
    return "Files";
  }
  return isScreenName(app) ? SCREENS[app].title : titleOf(app);
}

const CHAT_MARK_CLASS_NAME = "size-3.5 shrink-0 text-foreground/70";

/**
 * A built-in app's mark: the chat bubble for Chat, Files' folder, each page's
 * own, and for Memory and Skills the icon of their page in Settings.
 */
export function AppMark({
  app,
  className,
}: {
  app: BuiltInApp;
  className?: string;
}) {
  if (app === "chat") {
    return <ChatCircleIcon className={cn(CHAT_MARK_CLASS_NAME, className)} />;
  }
  if (app === "files") {
    return (
      <span
        className={cn(
          "flex size-3.5 shrink-0 items-center justify-center",
          className,
        )}
      >
        <FileSystemFolderGlyph className="h-3 w-auto" />
      </span>
    );
  }
  const Icon = isScreenName(app)
    ? SCREEN_MARKS[app]
    : app === "memory"
      ? SETTINGS_TAB_ICONS.Memory
      : app === "skills"
        ? SETTINGS_TAB_ICONS.Skills
        : GenericAppIcon;
  return (
    <Icon className={cn("size-3.5 shrink-0 text-foreground/70", className)} />
  );
}

/**
 * The chip at the start of the address field that says which of the app's
 * own apps the tab is in: its mark and its name, set off by a hairline; Chats
 * wears the bubbles of many chats, the page it goes to. A press on it goes
 * to the app where it has a place to go to. With
 * `nameFolds`, a narrow field (`@container/field`) shows the mark alone, so
 * the name after the chip keeps the room; without one, the chip's own name
 * truncates, so what follows it in the field keeps its place.
 */
export function AppChip({
  app,
  nameFolds = false,
  onPress,
}: {
  app: BuiltInApp;
  nameFolds?: boolean;
  onPress?: () => void;
}) {
  const face = (
    <>
      {app === "chat" ? (
        <ChatsCircleIcon className="size-3.5 shrink-0 text-foreground/70" />
      ) : (
        <AppMark app={app} />
      )}
      <span
        className={cn(
          nameFolds ? "@max-[28rem]/field:sr-only" : "min-w-0 truncate",
        )}
      >
        {appName(app)}
      </span>
    </>
  );
  const className = cn(FIELD_CHIP, !nameFolds && "min-w-0 shrink");
  if (!onPress) {
    return (
      <span className={className} data-app-chip={app}>
        {face}
      </span>
    );
  }
  return (
    <button
      className={cn(className, FIELD_CHIP_PRESSED)}
      data-app-chip={app}
      onClick={onPress}
      type="button"
    >
      {face}
    </button>
  );
}

/**
 * Set on a site's app chip for a moment as an app added from the page's
 * strip lands in it, which flashes it once (`globals.css`).
 */
export const SITE_APP_CHIP_ARRIVED = "data-arrived";

/**
 * The same chip ahead of the address of a page on an app's site: which app
 * the page is, and the press that opens its site card. `faded` for an app
 * that can't be used here yet, its icon gray and its name softer, and
 * `failed` adds a warning mark in the chip's own ink, and `badged` the
 * badge of an app chats work on the site of while its sign-in lapsed. The address after it
 * gives way first; the name truncates only past half the field.
 */
export function SiteAppChip({
  badged = false,
  className,
  faded = false,
  failed = false,
  icon,
  name,
  site,
  ...button
}: ComponentProps<"button"> & {
  badged?: boolean;
  faded?: boolean;
  failed?: boolean;
  icon?: string | undefined;
  name: string;
  site: string | undefined;
}) {
  return (
    <button
      className={cn(FIELD_CHIP, FIELD_CHIP_PRESSED, "max-w-[50cqw]", className)}
      data-site-app-chip
      type="button"
      {...button}
    >
      <span className="relative inline-flex shrink-0">
        <AppIcon
          className={cn(faded && "opacity-45 grayscale")}
          icon={icon}
          name={name}
          site={site}
          size="sm"
        />
        {badged && (
          <SignInBadge className="-top-1 -right-1 size-2 shadow-none ring-[1.5px] ring-[var(--field-fill,var(--card))]" />
        )}
      </span>
      <span
        className={cn(
          "truncate @max-[28rem]/field:sr-only",
          faded && "text-foreground/55",
        )}
      >
        {name}
      </span>
      {failed && (
        <WarningIcon
          aria-label="Couldn’t connect"
          className="size-3.5 shrink-0 text-foreground/60"
        />
      )}
    </button>
  );
}

/**
 * A chip, at the start of the address field: flush with its top,
 * start and bottom, out past the field's `px-3`. Its start wears the field's
 * own `rounded-lg`, so the two curves are one, and its end is square.
 */
// A label for where the tab is more than a control: the field's own fill,
// with a hairline down its square end a touch stronger than the field's
// ring, which is all that sets it off from the words after it.
export const FIELD_CHIP =
  "-ml-3 flex shrink-0 cursor-default items-center gap-1.5 self-stretch rounded-l-lg border-r border-foreground/8 px-2.5 text-[13px] font-medium text-foreground/80";

/**
 * A chip that can be pressed: under the pointer, and while what it opened is
 * open, its ink is full and it takes a fill a shade lighter than the field.
 */
export const FIELD_CHIP_PRESSED =
  "hover:bg-card/40 hover:text-foreground data-[state=open]:bg-card/40 data-[state=open]:text-foreground dark:hover:bg-foreground/4 dark:data-[state=open]:bg-foreground/4";

/**
 * The mark an address wears wherever it is kept, the mark its tab wears: a
 * site's icon, a folder's or a file's mark, a chat's type icon,
 * and a built-in page's own; a place inside an app wears the app's mark. A
 * memory or a skill opens in a Settings tab, and wears the icon of its page
 * there in place of the tab's gear.
 */
export function AddressMark({
  address,
  className,
}: {
  address: string;
  className?: string;
}): ReactNode {
  const target = targetOfAddress(address);
  if (!target) {
    return <AppMark app="" className={className} />;
  }
  if (target.kind === "page") {
    return (
      <PageFavicon
        className={cn("size-3.5", className)}
        hasTooltip={false}
        url={target.url}
      />
    );
  }
  if (target.kind === "path") {
    return target.isFolder ? (
      <FolderMark path={target.path} />
    ) : (
      <FileMark
        className={cn("size-4", className)}
        hostPath={target.path}
        name={shownName(target.path)}
      />
    );
  }
  const chat = chatOfHref(target.href);
  return chat === undefined ? (
    <AppMark app={appOfHref(target.href)} className={className} />
  ) : (
    <ChatGlyph chat={chat} className={cn(CHAT_MARK_CLASS_NAME, className)} />
  );
}

/** The built-in app a screen's href is in, for its mark. */
function appOfHref(href: string): BuiltInApp {
  const screen = matchScreen(href);
  switch (screen.kind) {
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "inbox":
    case "task": {
      return "chat";
    }
    case "computer": {
      return "files";
    }
    case "app":
    case "apps": {
      return "apps";
    }
    case "memory": {
      return "memory";
    }
    case "project": {
      return "projects";
    }
    case "skill": {
      return "skills";
    }
    case "setting": {
      return "settings";
    }
    case "namedScreen": {
      return screen.name;
    }
    case "activity":
    case "bookmarks":
    case "browser":
    case "chats":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "help":
    case "projects":
    case "scheduled":
    case "settings":
    case "tabGroup":
    case "unknown":
    case "windowTab": {
      return screenOfHref(href)?.name ?? "";
    }
  }
}

/** A name from an address read as words: `release-notes` as Release notes. */
function titleOf(name: string): string {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
