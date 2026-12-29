import { useShownSince } from "@/client/hooks/use-shown-since";
import { shownName } from "@instrument-org/shared";
import { CircleDashedIcon } from "@phosphor-icons/react/CircleDashed";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import { LeadGroundContext } from "@/client/components/lead-ground";
import {
  type AccountFace,
  AccountIcon,
} from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  ProjectMark,
  type ProjectMarkSpec,
} from "@/client/components/window/project-mark";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { displayLocale } from "@/client/lib/display-locale";
import { useScreenTheme } from "@/client/lib/favicon-url";
import type { ToastLine, ToastOptions } from "@/client/lib/toast-list";
import { cn } from "@/client/lib/utils";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { getFileType } from "@/shared/get-file-type";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import type { ComponentType, ReactNode } from "react";
import { use, useState } from "react";

// What a toast is about, as the picture that leads it and the line that names
// it. `about…` gives both, for a toast's options; `…Line` gives the line
// alone, for a trouble, which keeps its red mark. A dialog asking about one
// thing leads with the same picture (`AlertDialogHeader`'s `lead`).

type About = Pick<ToastOptions, "lead" | "line">;

/** A file or a folder, by its path or its name. */
export type FileSubject = {
  isFolder?: boolean;
  path: string;
  /** Whether `path` is where the file is, so a picture leads with itself. */
  isThere?: boolean;
  /** Its modified time where it was just written, so a picture leads as it is now. */
  version?: number;
};

export function aboutFile(file: FileSubject): About {
  return { lead: <FileLead {...file} />, line: fileText(file) };
}

/** Several files, led by the first two and named by the first. */
export function aboutFiles(files: readonly FileSubject[]): About {
  const [first, second] = files;
  if (!first) {
    return {};
  }
  if (!second) {
    return aboutFile(first);
  }
  return {
    lead: <FilePairLead back={second} front={first} />,
    line: {
      ...fileText(first),
      after: moreWords(files.length - 1),
    },
  };
}

/** A chat by its title, with how many tasks went with it. */
export function aboutChat(title: string | undefined, tasks = 0): About {
  return {
    lead: <GlyphLead icon={ChatCircleIcon} />,
    ...(title !== undefined && {
      line: {
        text: title,
        ...(tasks > 0 && {
          after: `and ${tasks === 1 ? "1 task" : `${tasks.toLocaleString(displayLocale)} tasks`}`,
        }),
      },
    }),
  };
}

/** A draft by its title. */
export function aboutDraft(title: string): About {
  return { lead: <GlyphLead icon={CircleDashedIcon} />, line: title };
}

/** A web page, a file or a chat, by its address, as a bookmark names one. */
export function aboutPage({
  title,
  url,
}: {
  title: string;
  url: string;
}): About {
  return { lead: <PageLead url={url} />, line: title || url };
}

/** A file's line beside its small icon. */
export function fileLine(file: FileSubject): ToastLine {
  return {
    ...fileText(file),
    icon: file.isFolder ? (
      <FileSystemFolderGlyph className="h-3 w-auto" />
    ) : (
      <FileTypeIcon className="size-3.5" fileName={shownName(file.path)} />
    ),
  };
}

/** A file just copied, named on one row behind its own picture or its small icon. */
export function copiedFile(
  path: string,
): Pick<ToastOptions, "icon" | "isRow" | "line"> {
  return {
    icon: <SmallPicture path={path} />,
    isRow: true,
    line: fileText({ path }),
  };
}

/** What a trouble with some files calls them in its title, and the line naming them. */
export function troubledFiles(files: readonly FileSubject[]): {
  line?: ToastLine;
  what: string;
} {
  const [first] = files;
  if (!first) {
    return { what: "that" };
  }
  const more = files.length - 1;
  return more === 0
    ? {
        line: fileLine(first),
        what: first.isFolder ? "the folder" : "the file",
      }
    : {
        line: { ...fileText(first), after: moreWords(more) },
        what: `${files.length.toLocaleString(displayLocale)} items`,
      };
}

/** The first of several names, and how many more there are. */
export function firstAndMore(names: readonly string[]) {
  const [first] = names;
  return first === undefined
    ? undefined
    : {
        text: first,
        ...(names.length > 1 && { after: moreWords(names.length - 1) }),
      };
}

/** What follows the first name of several. */
export function moreWords(more: number) {
  return `and ${more.toLocaleString(displayLocale)} more`;
}

function fileText({ isFolder = false, path }: FileSubject) {
  return { isFile: !isFolder, text: shownName(path) };
}

/** The square a mark that doesn't fill it stands in. */
export function LeadTile({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const isInDialog = use(LeadGroundContext) === "dialog";
  return (
    <span
      className={cn(
        "grid place-items-center overflow-hidden",
        isInDialog
          ? "size-12 rounded-xl bg-foreground/6"
          : "size-9 rounded-lg bg-(--toast-tile)",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The thumbnail of a file that is an image on this computer, and what to do when it doesn't load; no `src` for anything else. */
function useOwnPicture({ isFolder, isThere, path, version }: FileSubject) {
  const theme = useScreenTheme();
  const since = useShownSince();
  const [failed, setFailed] = useState(false);
  const isImage =
    isThere &&
    !isFolder &&
    getFileType({ filename: shownName(path) }) === "image";
  return {
    onError: () => {
      setFailed(true);
    },
    src:
      isImage && !failed
        ? getComputerThumbnailUrl({
            hostPath: path,
            size: 512,
            theme,
            version: version ?? since,
          })
        : "",
  };
}

/** A folder on a dialog, with no tile under it, as large as Files draws one: it is a shape of its own. */
export function FolderLead() {
  return <FileSystemFolderGlyph className="h-10 w-auto" />;
}

/** A file's own picture where it is an image on this computer, else its type's icon. */
export function FileLead(file: FileSubject) {
  const { isFolder, path } = file;
  const { onError, src } = useOwnPicture(file);
  if (src) {
    return <PictureLead onError={onError} src={src} />;
  }
  return (
    <LeadTile>
      <FileGlyph className="size-5.5" file={{ isFolder, path }} />
    </LeadTile>
  );
}

function SmallPicture({ path }: { path: string }) {
  const { onError, src } = useOwnPicture({ isThere: true, path });
  return src ? (
    <img
      alt=""
      className="h-5 w-7 rounded-sm bg-white object-cover"
      draggable={false}
      onError={onError}
      src={src}
    />
  ) : (
    <FileTypeIcon className="size-4.5" fileName={shownName(path)} />
  );
}

function FileGlyph({
  className,
  file,
}: {
  className: string;
  file: FileSubject;
}) {
  return file.isFolder ? (
    <FileSystemFolderGlyph className={cn("object-contain", className)} />
  ) : (
    <FileTypeIcon className={className} fileName={shownName(file.path)} />
  );
}

/** The back tile without the front one and 2px around it, so the toast's glass shows between them. */
const CLEAR_OF_FRONT = 'path("M0 0H27V27H20V16A9 9 0 0 0 11 7H0Z")';

/** Two files, the first in front. */
function FilePairLead({
  back,
  front,
}: {
  back: FileSubject;
  front: FileSubject;
}) {
  return (
    <span className="relative block size-9">
      <span
        className="absolute top-0 right-0 grid size-[27px] place-items-center rounded-[7px] bg-(--toast-tile)"
        style={{ clipPath: CLEAR_OF_FRONT }}
      >
        <FileGlyph
          className="size-4 translate-x-[3px] -translate-y-[3px]"
          file={back}
        />
      </span>
      <span className="absolute bottom-0 left-0 grid size-[27px] place-items-center rounded-[7px] bg-(--toast-tile)">
        <FileGlyph className="size-4.25" file={front} />
      </span>
    </span>
  );
}

/** One of the app's own icons, as a chat's. */
export function GlyphLead({
  icon: Icon,
}: {
  icon: ComponentType<{ className?: string }>;
}) {
  const isInDialog = use(LeadGroundContext) === "dialog";
  return (
    <LeadTile className="text-muted-foreground">
      <Icon className={isInDialog ? "size-6.5" : "size-5"} />
    </LeadTile>
  );
}

/** A picture itself: a capture, wide, or an image file. */
export function PictureLead({
  isWide = false,
  onError,
  src,
}: {
  isWide?: boolean;
  onError?: () => void;
  src: string;
}) {
  return (
    <img
      alt=""
      className={cn(
        "h-9 rounded-md bg-white object-cover object-top ring-1 ring-black/12",
        isWide ? "w-12" : "w-9",
      )}
      draggable={false}
      onError={onError}
      src={src}
    />
  );
}

/** A project's own mark. */
export function ProjectLead({ project }: { project: ProjectMarkSpec }) {
  const isInDialog = use(LeadGroundContext) === "dialog";
  return (
    <ProjectMark
      className={
        isInDialog ? "size-12 rounded-xl text-2xl" : "size-9 rounded-lg text-lg"
      }
      project={project}
    />
  );
}

/** An app or a site, by its icon, with its account's mark given a `face`. */
export function AppLead({
  face,
  icon,
  name,
  site,
}: {
  face?: AccountFace | undefined;
  icon?: string | undefined;
  name: string;
  site?: string | undefined;
}) {
  const ground = use(LeadGroundContext);
  return (
    <AccountIcon face={face} size={ground === "dialog" ? 20 : 16}>
      <AppIcon
        ground={ground}
        icon={icon}
        name={name}
        plate
        site={site}
        size={ground === "dialog" ? "lg" : "md"}
      />
    </AccountIcon>
  );
}

function PageLead({ url }: { url: string }) {
  const filePath = hostPathOfFileUrl(url);
  if (filePath !== undefined) {
    return <FileLead path={filePath} />;
  }
  return /^https?:/i.test(url) ? (
    <AppIcon ground="toast" plate site={url} />
  ) : (
    <GlyphLead icon={ChatCircleIcon} />
  );
}
