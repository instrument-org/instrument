import { scrollFrameByKey } from "@/client/lib/screen-scroll";
import { isPersonPresent } from "@/client/lib/person-present";
import { copiedFile } from "@/client/components/toast-leads";
import { DeveloperCause } from "@/client/components/developer-cause";
import { useFoldedRowItems } from "@/client/components/window/folded-row-items";
import { useAddToChatBeside } from "@/client/components/window/use-add-to-chat-beside";
import { fileViewerWrapLinesAtom } from "@/client/atoms/file-viewer-wrap-lines";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { SoftKey } from "@/client/components/soft-key";
import { ArrivingFile } from "@/client/components/window/arriving-file";
import { FileMark } from "@/client/components/window/file-mark";
import {
  getComputerThumbnailUrl,
  isShownAsPng,
  pngUrlOf,
  versionOfComputerFileUrl,
} from "@/client/lib/computer-file-url";
import {
  LazyArchiveViewer,
  LazyCsvViewer,
  LazyDocxViewer,
  LazyIWorkViewer,
  LazyJsonlViewer,
  LazyNotebookViewer,
  LazyParquetViewer,
  LazyPdfViewer,
  LazyPptxViewer,
  LazySqliteViewer,
  LazyXlsxViewer,
} from "@/client/lib/document-viewers";
import {
  copyFile,
  copyFileText,
  downloadFile,
  hasTextToCopy,
} from "@/client/lib/file-actions";
import { getLanguageFromFilePath } from "@/client/lib/file-extension-to-language";
import { textToShow } from "@/shared/text-encoding";
import { flushFileWrites } from "@/client/lib/file-flush";
import {
  CODE_OR_VIDEO_EXTENSIONS,
  type FileType,
  getFileType,
  looksLikeText,
  MAX_UNKNOWN_TEXT_BYTES,
  mayShowAsText,
  TEXT_SNIFF_BYTES,
} from "@/shared/get-file-type";
import {
  fileRowWords,
  hasFilesView,
  showInFolder,
} from "@/client/lib/show-in-files";
import { cn } from "@/client/lib/utils";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { printFile } from "@/client/lib/print-file";
import { isPrintableFile } from "@/shared/print-file";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { LinkRowItems } from "@/client/components/window/place-items";
import { destinationsOf, useFileRowRuns } from "@/client/hooks/use-open-target";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import {
  TOOLBAR_CONTROL_CLASSNAME,
  TOOLBAR_ICON_BUTTON_CLASSNAME,
  TOOLBAR_OUTLINED_BUTTON_CLASSNAME,
} from "@/client/components/toolbar-control";
import { rpcClient } from "@/client/rpc/client";
import {} from "@instrument-org/workspace/client";
import { ArrowElbowDownLeftIcon } from "@phosphor-icons/react/ArrowElbowDownLeft";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/ArrowUUpLeft";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { DotsThreeOutlineVerticalIcon } from "@phosphor-icons/react/DotsThreeOutlineVertical";
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { XIcon } from "@phosphor-icons/react/X";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { motion } from "motion/react";
import {
  type ComponentProps,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "@/client/lib/toast";

import { useFileActionVisibility } from "../hooks/use-file-action-visibility";
import { useFileDrag } from "../hooks/use-file-drag";
import { useFileOpenControl } from "../hooks/use-file-open-control";
import { useSyntaxHighlighting } from "../hooks/use-syntax-highlighting";
import { AskSelection } from "./document-viewers/ask-selection";
import {
  ViewerRowEnds,
  ViewerToolbar,
  ViewerToolbarSpacer,
} from "./document-viewers/viewer-toolbar";
import { ViewerSurface } from "./document-viewers/viewer-surface";
import { ShownFileMenuItems } from "./file-actions-menu";
import { FileLoading, OneFileWait } from "./file-loading";
import { FilePreviewFallback } from "./file-preview-fallback";
import { ShowInFolderIcon } from "./icons/reveal-in-folder";
import { ImageViewer } from "./image-viewer";
import { DrawingPicture } from "./excalidraw-editor/drawing-picture";
import { loadExcalidraw } from "./excalidraw-editor/load-excalidraw";
import { OpenInAppMenuItems } from "./open-in-app";
import { OpenFileButton } from "./open-file-button";
import { PictureMenu } from "./picture-menu";
import {
  UpdatedNote,
  UpdatedNoteContext,
  useUpdatedNote,
} from "./updated-note";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { dropdownMenuComponents } from "./ui/menu-components";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

// The editor and everything under it (Milkdown, CodeMirror's languages) load
// the first time a Markdown file is opened for editing, not with the viewer.
const MarkdownEditor = lazy(() =>
  import("./markdown-editor/markdown-editor").then((module) => ({
    default: module.MarkdownEditor,
  })),
);

// The code editor (CodeMirror and its languages) loads the first time a code
// or text file is opened where it can be edited.
const CodeFileEditor = lazy(() =>
  import("./code-editor/code-file-editor").then((module) => ({
    default: module.CodeFileEditor,
  })),
);

// The drawing canvas (Excalidraw) loads the first time a drawing is opened
// where it can be edited, after `loadExcalidraw` has pointed it at its fonts.
const ExcalidrawFileEditor = lazy(async () => {
  await loadExcalidraw();
  const module = await import("./excalidraw-editor/excalidraw-file-editor");
  return { default: module.ExcalidrawFileEditor };
});

/**
 * Wrapping is entirely ours to decide: the highlighter hands back tokens as
 * inline spans inside one `<pre>`, so it reflows like any other markup and
 * nothing about the wrapped view is lost or approximated. Breaking is
 * `break-word` rather than `break-all` so a line only breaks mid-token when
 * the token could not fit a line of its own -- a minified bundle or a base64
 * blob wraps, an ordinary identifier stays whole.
 */
const wrapLinesClassName = "whitespace-pre-wrap wrap-break-word";

function CodeView({
  filename,
  url,
  wrapLines,
}: {
  filename: string;
  url: string;
  wrapLines: boolean;
}) {
  const { data, error, isLoading } = useFileText(url);

  const language = getLanguageFromFilePath(filename);
  const { highlightedHtml, isHighlightable } = useSyntaxHighlighting({
    code: data,
    language,
  });

  if (isLoading) {
    return <FileLoading />;
  }

  if (error) {
    return <FileTextError error={error} />;
  }

  if (highlightedHtml) {
    return (
      <div
        className={cn(
          "p-4 text-sm",
          wrapLines && "[&_pre]:wrap-break-word [&_pre]:whitespace-pre-wrap",
        )}
        dangerouslySetInnerHTML={{ __html: highlightedHtml.join("\n") }}
      />
    );
  }

  const plain = (
    <pre
      className={cn(
        "p-4 text-sm text-foreground",
        wrapLines && wrapLinesClassName,
      )}
    >
      {data}
    </pre>
  );

  if (isHighlightable) {
    // Delay showing plain text fallback to give syntax highlighting time to load
    return (
      <motion.div
        animate={{ opacity: 1 }}
        initial={{ opacity: 0 }}
        transition={{ delay: 0.3, duration: 0 }}
      >
        {plain}
      </motion.div>
    );
  }

  return plain;
}

function FileTextError({ error }: { error: unknown }) {
  return (
    <div className="flex size-full items-center justify-center p-8">
      <Alert className="max-w-2xl" variant="destructive">
        <AlertTitle>Couldn’t open the file</AlertTitle>
        <AlertDescription>
          <DeveloperCause cause={error} />
        </AlertDescription>
      </Alert>
    </div>
  );
}

/**
 * A `.txt` is as likely to be a letter as a log, so it is read rather than
 * inspected: the reading typeface and a Markdown file's measure, wrapped
 * at the viewer's width instead of running off the right edge on one line.
 *
 * `pre-wrap` is what keeps that honest. The file's own line breaks, blank lines
 * and indentation are content -- a hard-wrapped paragraph, an indented list, a
 * signature block -- and reflowing them, as a markdown pass would, changes the
 * document rather than presenting it. Wrapping only happens where a line is too
 * long for the width on offer.
 */
function PlainTextView({
  url,
  wrapLines,
}: {
  url: string;
  wrapLines: boolean;
}) {
  const { data, error, isLoading } = useFileText(url);

  if (isLoading) {
    return <FileLoading />;
  }

  if (error) {
    return <FileTextError error={error} />;
  }

  return (
    <div
      className={cn(
        "p-8 text-sm/relaxed text-foreground",
        wrapLines ? wrapLinesClassName : "whitespace-pre",
      )}
    >
      {data}
    </div>
  );
}

function useFileText(url: string) {
  return useQuery({
    // The URL carries the file's mtime, so a save is a new key and a new
    // fetch. Holding the last text through it is what keeps the pane from
    // blanking to a loading state on every save of a file someone is editing
    // outside the app: the old bytes stay up, and the new ones replace them
    // when they arrive.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch file: ${response.statusText}`);
      }
      return textToShow(new Uint8Array(await response.arrayBuffer()));
    },
    queryKey: ["file-text", url],
    retry: false, // Ensures fast failure
  });
}

/**
 * What a file is, by its name and type, or by its first bytes where the name
 * leaves it open: a file with no extension and no type given is text when they
 * read as text, as a `2024` or a `notes` someone wrote does; one with an
 * extension no viewer is listed for is code when they do, up to
 * `MAX_UNKNOWN_TEXT_BYTES`; and a `.ts` or `.mts` is code when they do and a
 * video when they don't. Undefined while
 * those are first read. A read that fails leaves the file as it was last read,
 * since an open file that is moved is gone from its old address before its new
 * one is known.
 */
function useFileType(file: ViewerFile): FileType | undefined {
  const named = getFileType(file);
  const extensionStart = file.filename.lastIndexOf(".");
  const codeOrVideo =
    named === "code" &&
    file.mimeType === undefined &&
    CODE_OR_VIDEO_EXTENSIONS.has(
      file.filename.slice(extensionStart + 1).toLowerCase(),
    );
  const unknownExtension =
    file.mimeType === undefined && mayShowAsText(file.filename);
  const reads =
    codeOrVideo ||
    unknownExtension ||
    (named === "unknown" && file.mimeType === undefined && extensionStart <= 0);
  const isText = useQuery({
    enabled: reads,
    // Kept through a save, which changes the URL, so the file does not blink
    // back to loading.
    placeholderData: keepPreviousData,
    // The first chunk the channel sends and no more, since the file may be
    // any size. Not a range: no range fits an empty file, which is text.
    queryFn: ({ signal }) =>
      fileLooksLikeText(
        file.url,
        signal,
        unknownExtension ? MAX_UNKNOWN_TEXT_BYTES : Infinity,
      ),
    queryKey: ["file-looks-like-text", file.url],
    retry: false,
  });
  const [lastRead, setLastRead] = useState(isText.data);
  if (isText.data !== undefined && isText.data !== lastRead) {
    setLastRead(isText.data);
  }
  const looksText = isText.data ?? lastRead;
  if (!reads) {
    return named;
  }
  if (looksText === undefined && isText.isPending) {
    return undefined;
  }
  if (codeOrVideo) {
    return looksText === true ? "code" : "video";
  }
  if (looksText !== true) {
    return named;
  }
  return unknownExtension ? "code" : "text";
}

async function fileLooksLikeText(
  url: string,
  signal: AbortSignal,
  maxBytes: number,
): Promise<boolean> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to read file: ${response.statusText}`);
  }
  if (!response.body) {
    return false;
  }
  if (Number(response.headers.get("Content-Length")) > maxBytes) {
    void response.body.cancel();
    return false;
  }
  const reader = response.body.getReader();
  const { value = new Uint8Array() } = await reader.read();
  void reader.cancel();
  return looksLikeText(value.subarray(0, TEXT_SNIFF_BYTES));
}

// Both hosts (a tab and Quick Look) give the viewer the
// space they have, so there is no intrinsic-size variant left to pick. Exported
// for the panel's placeholder frame, which stands in while a file is being
// looked up and has to be the same card.
//
// The card is a different ground from the one markdown is drawn on everywhere
// else, so it names itself: anything inside that has to paint its own
// background -- a table's scroll fade, the controls that stand on it -- reads
// `--markdown-surface` rather than assuming the window's.
const fileViewerClassName =
  "flex h-full w-full flex-col overflow-hidden rounded-xl bg-card shadow-sm [--markdown-surface:var(--card)]";

interface ViewerContext {
  /** The page a PDF opens at. */
  atPage?: number;
  /** The moment in seconds a video starts at. */
  atTime?: number;
  /** Whether the file opens as a live editor (code, text, CSV) rather than a view. */
  editable: boolean;
  fallback: ReactNode;
  file: ViewerFile;
  imageLoadError: boolean;
  onImageError: () => void;
  onMediaError: (fallbackExtension: string) => void;
  /** A page's file drawn as its page, when the surface around the viewer can draw one. */
  page?: ReactNode;
  /** Whether video and audio may start playing as they open. */
  autoPlay: boolean;
  /** Whether the video or sound player takes the keyboard from the screen around it. */
  playerTakesKeyboard: boolean;
  /** Whether video and audio stay quiet whatever else is true. */
  silent: boolean;
  wrapLines: boolean;
}

// The player (Video.js and its skin) loads the first time a video or a sound
// is opened, not with the viewer.
const VideoPlayer = lazy(() =>
  import("./media-player").then((module) => ({
    default: module.VideoPlayer,
  })),
);
const AudioPlayer = lazy(() =>
  import("./media-player").then((module) => ({
    default: module.AudioPlayer,
  })),
);

/**
 * A video or a sound, in the one player its file calls for. A file typed as
 * video is read first (`files.probeMedia`), and one with no picture (a voice
 * recording in WebM) opens in the sound player; where it cannot be read it
 * opens as its extension says. Nothing is mounted until then, so no player is
 * ever made to find out and thrown away. It opens paused, the way a movie
 * opened from the desktop does, unless the surface asks for it to start (where
 * a person is looking through files) and they are here (`isPersonPresent`),
 * decided once, as it opens. A file renamed or moved goes on in the player it
 * is in.
 */
function MediaViewer({
  context: {
    atTime,
    autoPlay,
    fallback,
    file,
    onMediaError,
    playerTakesKeyboard,
    silent,
  },
  kind,
}: {
  context: ViewerContext;
  kind: "audio" | "video";
}) {
  const [startsPlaying] = useState(() => autoPlay && isPersonPresent());
  const probe = useQuery(
    rpcClient.files.probeMedia.queryOptions({
      input: kind === "video" && !silent ? { path: file.hostPath } : skipToken,
      // Asked afresh each time a file opens, so a file written since is read
      // again; the main process keeps the answer per version.
      gcTime: 0,
      // The player stays up while the file is asked about at a new path.
      placeholderData: keepPreviousData,
      retry: false,
    }),
  );
  if (silent && kind === "video") {
    // A thumbnail: the video's first frame, with nothing to press. Never
    // `autoplay`, which a copy React builds and discards would do unseen.
    return (
      <video
        className="size-full object-contain"
        muted
        onError={() => {
          onMediaError("mp4");
        }}
        playsInline
        src={file.url}
      />
    );
  }
  if (kind === "video" && probe.isPending) {
    return null;
  }
  const isSound = kind === "audio" || probe.data?.picture === false;
  return (
    <ViewerSurface fallback={fallback} resetKey={file.url}>
      {isSound ? (
        <AudioPlayer
          autoPlay={startsPlaying}
          name={file.filename}
          onError={() => {
            onMediaError(kind === "audio" ? "mp3" : "mp4");
          }}
          src={file.url}
          takesKeyboard={playerTakesKeyboard}
        />
      ) : (
        <VideoPlayer
          autoPlay={startsPlaying}
          hostPath={file.hostPath}
          {...(atTime === undefined ? {} : { startAt: atTime })}
          onError={() => {
            onMediaError("mp4");
          }}
          src={file.url}
          takesKeyboard={playerTakesKeyboard}
        />
      )}
    </ViewerSurface>
  );
}

/**
 * How a file type reaches the screen.
 *
 * `scrolls: "self"` means the viewer manages its own scrolling and fills the
 * content area; the others sit inside the shared scroll container. Declared as
 * an exhaustive record so a new `FileType` is a type error until it is routed.
 *
 * Only images and video wrap themselves in our own context menu. The document
 * viewers deliberately do not, and it is worth saying why, because supplying
 * one looks like an improvement until you use it: our menu suppresses the
 * native one, so right-clicking a selection loses Copy and Look Up and offers
 * Open With and Save a Copy in their place -- actions about the file, presented as
 * though they were about the text just highlighted. That is worse than a menu
 * with less in it. Formats whose selection the browser cannot see keep a
 * keyboard copy binding inside their own viewer instead.
 */
interface ViewerEntry {
  /**
   * Whether this format's viewer opens a `ViewerToolbar` beneath the title
   * row. Declared here rather than read off the rendered tree, because
   * the answer decides which row closes the chrome band and the title row has
   * to know on its first frame -- a viewer mounts its toolbar only once the
   * document has parsed, so anything that observes the tree draws the hairline
   * under the title row and then moves it a row down when the file lands.
   */
  hasToolbar: boolean;
  /** Whether the format opens as an editor where the surface allows (`editable`). */
  edits?: true;
  render: (context: ViewerContext) => ReactNode;
  scrolls: "container" | "self";
}

const VIEWERS = {
  archive: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyArchiveViewer file={file} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  audio: {
    hasToolbar: false,
    render: (context) => <MediaViewer context={context} kind="audio" />,
    scrolls: "container",
  },
  code: {
    hasToolbar: false,
    edits: true,
    render: (context) =>
      context.editable
        ? renderCodeEditor(context, "code")
        : renderCode(context),
    scrolls: "container",
  },
  csv: {
    hasToolbar: true,
    edits: true,
    render: ({ editable, fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyCsvViewer
          editable={editable}
          filename={file.filename}
          hostPath={file.hostPath}
          url={file.url}
        />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  docx: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <AskSelection path={file.hostPath}>
          <LazyDocxViewer filename={file.filename} url={file.url} />
        </AskSelection>
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  excalidraw: {
    hasToolbar: false,
    edits: true,
    render: (context) =>
      context.editable ? (
        <ViewerSurface fallback={context.fallback} resetKey={context.file.url}>
          <div className="absolute inset-0">
            <Suspense fallback={<FileLoading />}>
              <ExcalidrawFileEditor hostPath={context.file.hostPath} />
            </Suspense>
          </div>
        </ViewerSurface>
      ) : (
        <DrawingPicture fallback={renderCode(context)} url={context.file.url} />
      ),
    scrolls: "container",
  },
  // A page is what a browser is for, and a file tab shows one in a guest.
  // Here the file is its text, edited where the surface allows it, unless the
  // surface around the viewer hands over the page drawn.
  html: {
    hasToolbar: false,
    edits: true,
    render: (context) =>
      context.page ??
      (context.editable
        ? renderCodeEditor(context, "code")
        : renderCode(context)),
    scrolls: "container",
  },
  image: {
    hasToolbar: false,
    render: ({ fallback, file, imageLoadError, onImageError }) =>
      imageLoadError ? (
        <div className="flex size-full items-center justify-center">
          {fallback}
        </div>
      ) : (
        <PictureMenu file={file}>
          <PictureFileViewer
            file={file}
            key={file.hostPath}
            onError={onImageError}
          />
        </PictureMenu>
      ),
    scrolls: "container",
  },
  iwork: {
    hasToolbar: false,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyIWorkViewer filename={file.filename} url={file.url} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  jsonl: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyJsonlViewer url={file.url} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  markdown: {
    hasToolbar: false,
    edits: true,
    // A file that can't be edited here, a look at it or a past version of it,
    // is the same editor, read-only.
    render: (context) => (
      <Suspense fallback={<FileLoading />}>
        <MarkdownEditor
          hostPath={context.file.hostPath}
          readOnly={!context.editable}
        />
      </Suspense>
    ),
    scrolls: "self",
  },
  notebook: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyNotebookViewer url={file.url} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  parquet: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazyParquetViewer url={file.url} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  pdf: { edits: true, hasToolbar: true, render: renderPdf, scrolls: "self" },
  photoshop: {
    hasToolbar: false,
    render: ({ fallback, file, imageLoadError, onImageError }) => {
      const previewUrl = getComputerThumbnailUrl({
        hostPath: file.hostPath,
        size: 1024,
        // System previews do not depend on the app's theme.
        theme: "light",
        version: versionOfComputerFileUrl(file.url),
      });
      return imageLoadError || !previewUrl ? (
        <div className="flex size-full items-center justify-center">
          {fallback}
        </div>
      ) : (
        <ContextMenu>
          <ContextMenuTrigger className="size-full">
            <ImageViewer
              file={file}
              key={file.hostPath}
              onError={onImageError}
              previewUrl={previewUrl}
            />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ShownFileMenuItems file={file} />
          </ContextMenuContent>
        </ContextMenu>
      );
    },
    scrolls: "container",
  },
  pptx: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <AskSelection path={file.hostPath}>
          <LazyPptxViewer filename={file.filename} url={file.url} />
        </AskSelection>
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  sqlite: {
    hasToolbar: true,
    render: ({ fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <LazySqliteViewer url={file.url} />
      </ViewerSurface>
    ),
    scrolls: "self",
  },
  text: {
    hasToolbar: false,
    edits: true,
    render: (context) =>
      context.editable ? (
        renderCodeEditor(context, "text")
      ) : (
        <PlainTextView url={context.file.url} wrapLines={context.wrapLines} />
      ),
    scrolls: "container",
  },
  unknown: {
    hasToolbar: false,
    render: ({ fallback }) => (
      <div className="flex size-full items-center justify-center">
        {fallback}
      </div>
    ),
    scrolls: "container",
  },
  video: {
    hasToolbar: false,
    render: (context) => (
      <ContextMenu>
        <ContextMenuTrigger className="size-full">
          <MediaViewer context={context} kind="video" />
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ShownFileMenuItems file={context.file} />
        </ContextMenuContent>
      </ContextMenu>
    ),
    scrolls: "container",
  },
  xlsx: {
    hasToolbar: true,
    edits: true,
    render: ({ editable, fallback, file }) => (
      <ViewerSurface fallback={fallback} resetKey={file.url}>
        <AskSelection path={file.hostPath}>
          <LazyXlsxViewer
            editable={editable}
            filename={file.filename}
            hostPath={file.hostPath}
            url={file.url}
          />
        </AskSelection>
      </ViewerSurface>
    ),
    scrolls: "self",
  },
} satisfies Record<FileType, ViewerEntry>;

/**
 * Whether a file of this type opens as an editor in its own tab.
 *
 * @testonly
 */
export function opensAsEditor(fileType: FileType): boolean {
  const viewer: ViewerEntry = VIEWERS[fileType];
  return viewer.edits === true;
}

/**
 * A file that is text under the covers shown as that text, in the code
 * editor, in place of the view its type gets.
 */
const SOURCE_VIEWER: ViewerEntry = {
  hasToolbar: false,
  render: (context) => renderCodeEditor(context, "code"),
  scrolls: "container",
};

/** A file with nothing in its name to go on, while its first bytes are read. */
const READING_VIEWER: ViewerEntry = {
  hasToolbar: false,
  render: () => <FileLoading />,
  scrolls: "container",
};

function renderCode({ file, wrapLines }: ViewerContext) {
  return (
    <CodeView filename={file.filename} url={file.url} wrapLines={wrapLines} />
  );
}

/**
 * A code or text file as a live editor. It fills the scroll container and
 * scrolls itself, which is what lets it draw only the lines in view of a
 * long file.
 */
function renderCodeEditor(
  { file, wrapLines }: ViewerContext,
  variant: "code" | "text",
) {
  return (
    <div className="absolute inset-0">
      <Suspense fallback={<FileLoading />}>
        <CodeFileEditor
          filename={file.filename}
          hostPath={file.hostPath}
          key={variant}
          variant={variant}
          wrapLines={wrapLines}
        />
      </Suspense>
    </div>
  );
}

/** An Illustrator file has a PDF in it to look at, and its artwork beside that, which a save would leave behind. */
const EDITABLE_PDF = /\.pdf$/i;

function renderPdf({ atPage, editable, fallback, file }: ViewerContext) {
  return (
    <ViewerSurface fallback={fallback} resetKey={file.url}>
      <AskSelection path={file.hostPath}>
        <LazyPdfViewer
          editable={editable && EDITABLE_PDF.test(file.filename)}
          filename={file.filename}
          hostPath={file.hostPath}
          url={file.url}
          {...(atPage === undefined ? {} : { atPage })}
        />
      </AskSelection>
    </ViewerSurface>
  );
}

/**
 * What a file that is text under the covers is shown as when it is not shown
 * as its text, for the menu's way back from the source; absent for a file
 * whose only view is its text, or whose view is not text.
 */
export function richViewName(
  fileType: FileType,
  filename: string,
  hasPage: boolean,
): string | undefined {
  switch (fileType) {
    case "csv":
    case "jsonl": {
      return "table";
    }
    case "excalidraw": {
      return "drawing";
    }
    case "html": {
      return hasPage ? "page" : undefined;
    }
    case "image": {
      return /\.svg$/i.test(filename) ? "image" : undefined;
    }
    case "markdown": {
      return "document";
    }
    case "notebook": {
      return "notebook";
    }
    case "archive":
    case "audio":
    case "code":
    case "docx":
    case "iwork":
    case "parquet":
    case "pdf":
    case "photoshop":
    case "pptx":
    case "sqlite":
    case "text":
    case "unknown":
    case "video":
    case "xlsx": {
      return undefined;
    }
  }
}

const fileViewerHeaderActionClassName = cn(
  TOOLBAR_CONTROL_CLASSNAME,
  "h-7 gap-1.5 px-2 text-xs has-[>svg]:px-2",
);

/**
 * A file, viewed or edited. The caller keys it on the file it opened: a
 * `hostPath` that changes under one viewer is that same file renamed or moved,
 * which a live editor in it goes on editing as it was.
 */
export function FileViewer({
  atPage,
  atTime,
  actionsInto,
  actionsTrail,
  arrival,
  autoPlay = false,
  className,
  editable = false,
  file,
  keyboardHome = false,
  nameInRow = false,
  onClose,
  onInfo,
  onOpen,
  onLeaveSource,
  page,
  pageMenu,
  playerTakesKeyboard = true,
  silent = false,
}: {
  /** The page a PDF opens at, as a link to a page in it names. */
  atPage?: number;
  /** The moment in seconds a video starts at, as a reply's card was pressed on. */
  atTime?: number;
  /**
   * Where the file's actions go when the surface around the viewer has a row
   * of its own for them: the viewer then wears no head, and draws its actions
   * there once the element is up.
   */
  actionsInto?: HTMLElement | null;
  /** Buttons of the caller's own, after the viewer's in the row it draws them into. */
  actionsTrail?: ReactNode;
  /** What the file says in place of its content while a cloud service has yet to deliver it. */
  arrival?: ComponentProps<typeof ArrivingFile>["wait"];
  /**
   * Whether a video or a sound starts playing as it opens, for a person looking
   * through files: Quick Look and a file opened from the file browser. A file
   * reached any other way, such as one an agent opens, waits for a press.
   */
  autoPlay?: boolean;
  // Set by a caller that already draws the surface this sits in, so the viewer
  // can drop its own card and fill the frame instead of nesting inside it.
  className?: string;
  /**
   * Whether a Markdown file opens as a live editor; a code, plain text or
   * HTML file as a live code editor; and a CSV as an editable grid. A file
   * that is text under the covers but has a view of its own (Markdown, a
   * page, a table, an SVG) also offers its source in the code editor, from
   * the menu. For a surface that is the file's own place (its tab); a glance
   * at a file (Quick Look) keeps the static views.
   */
  editable?: boolean;
  file: ViewerFile;
  /**
   * Whether the screen showing the file is worked from it, so the keyboard
   * lands in it as the screen comes up (`keyboard-home.ts`): in a live
   * editor's words, or the file's view.
   */
  keyboardHome?: boolean;
  /**
   * Whether the file's name and Open stand at the ends of the viewer's own
   * row, in place of a head (the Files preview). A viewer with no row of its
   * own gets one with the two alone.
   */
  nameInRow?: boolean;
  onClose?: () => void;
  /** The file's info card, where the screen holding the viewer has one. */
  onInfo?: () => void;
  /** Opens the file where its folder opens files, for a glance at it from that folder (Quick Look). */
  onOpen?: () => void;
  /**
   * Set by a surface showing a page's file as its source because it was
   * asked to, where the page is shown elsewhere: the menu's way back from
   * the source calls it.
   */
  onLeaveSource?: () => void;
  /**
   * A page's file drawn as its page, from a surface that can draw one; the
   * viewer shows it, and offers the source from the menu. Consulted for an
   * HTML file alone.
   */
  page?: ReactNode;
  /** The page's own items for the menu, while `page` is drawn: its zoom, Print and the rest a browser offers. */
  pageMenu?: ReactNode;
  /**
   * Whether a video or a sound's player takes the keyboard from the screen
   * around it, so its keys answer without a click. Off beside a folder's
   * rows, whose keys walk the folder.
   */
  playerTakesKeyboard?: boolean;
  /** Set where video and audio must never play sound, such as a thumbnail. */
  silent?: boolean;
}) {
  const { filename, hostPath, mimeType, url } = file;
  const [sourceChosen, setSourceChosen] = useState(false);
  const [wrapLines, setWrapLines] = useAtom(fileViewerWrapLinesAtom);
  const [mediaLoadError, setMediaLoadError] = useState(false);
  const [mediaErrorType, setMediaErrorType] = useState<string | undefined>();
  const [imageErrorUrl, setImageErrorUrl] = useState<null | string>(null);
  const imageLoadError = imageErrorUrl === url;
  // A video or sound that stopped as its file moved plays from its new path.
  const [mediaPath, setMediaPath] = useState(hostPath);
  if (mediaPath !== hostPath) {
    setMediaPath(hostPath);
    setMediaLoadError(false);
  }
  const contentRef = useRef<HTMLDivElement>(null);
  // How many of the viewer's rows are up to take the name and Open
  // (`nameInRow`); with none, the viewer draws a row of its own for them.
  const [rowsUp, setRowsUp] = useState(0);
  const claimRow = () => {
    setRowsUp((count) => count + 1);
    return () => {
      setRowsUp((count) => count - 1);
    };
  };
  const isInRow = actionsInto !== undefined;

  const readType = useFileType(file);
  // The file's apps are in the menu, its usual app first. Over a file the
  // viewer cannot show, where opening it elsewhere is the point, the
  // viewer's own head has them as a button.
  const hasOpenButton =
    !isInRow &&
    !nameInRow &&
    (readType === "unknown" || imageLoadError || mediaLoadError);
  const openControl = useFileOpenControl(file, {
    loadCandidates: hasOpenButton,
  });
  const fileType = readType ?? "unknown";
  // The source is where a file with a view of its own goes to be edited as
  // its text; it is out of the way, in the menu, because the view is how the
  // file is meant to be read and edited.
  const richView = editable
    ? richViewName(
        fileType,
        filename,
        page !== undefined || onLeaveSource !== undefined,
      )
    : undefined;
  const showsSource =
    richView !== undefined && (sourceChosen || onLeaveSource !== undefined);

  useEffect(() => {
    contentRef.current?.scrollTo({ behavior: "instant", top: 0 });
  }, [showsSource]);

  // What is on screen is the file's own text, so the wrap preference governs
  // it: the code and plain text viewers always, an HTML file with no page
  // drawn for it, and any file while its source is showing.
  const showsFileText =
    fileType === "code" ||
    fileType === "text" ||
    (fileType === "html" && page === undefined) ||
    showsSource;
  // A write to the file reaches the viewer as a new version of its URL. The
  // live editors pull writes in themselves, and a version of theirs is as
  // often their own save, so they say when a write came from elsewhere
  // through `UpdatedNoteContext`; every other view is replaced whole by the
  // new version. The watch's first answer only adds a version to a URL that
  // had none, and is not a write; nor is a rename or a move, which keeps the
  // version.
  const pullsWrites =
    editable &&
    (showsSource ||
      fileType === "code" ||
      fileType === "csv" ||
      fileType === "excalidraw" ||
      fileType === "markdown" ||
      (fileType === "pdf" && EDITABLE_PDF.test(filename)) ||
      fileType === "text" ||
      (fileType === "xlsx" && /\.xlsx$/i.test(filename)) ||
      (fileType === "html" && page === undefined));
  const updated = useUpdatedNote();
  const { mark: markUpdated } = updated;
  const version = versionOfComputerFileUrl(url);
  const shownVersion = useRef(version);
  useEffect(() => {
    const before = shownVersion.current;
    if (version === "" || version === before) {
      return;
    }
    shownVersion.current = version;
    if (before !== "" && !pullsWrites) {
      // The version is when the file was written, for a write said late.
      const writtenAt = Number(version);
      markUpdated(Number.isFinite(writtenAt) ? writtenAt : undefined);
    }
  }, [markUpdated, pullsWrites, version]);
  const fileActions = useFileActionVisibility(file);
  // In the tab's row, the controls the row folds come first in the menu.
  const folded = useFoldedRowItems();
  // Copying the whole file is rare enough to live in the menu rather than
  // take a place in the head beside opening it.
  const canCopy = fileActions.showCopy;
  const canPrint = isPrintableFile(hostPath) && !imageLoadError;
  const hasHeaderMenuActions =
    onInfo != null ||
    canCopy ||
    fileActions.showDownload ||
    fileActions.showReveal;
  const showOverflowMenu =
    isInRow ||
    canPrint ||
    canCopy ||
    fileActions.showDownload ||
    fileActions.showReveal ||
    richView !== undefined ||
    showsFileText;

  const handleDownload = async () => {
    await downloadFile(file);
  };
  const fileRowRuns = useFileRowRuns()(() => hostPath, "file");
  const addToChat = useAddToChatBeside();
  // The file's rows from the list every file menu reads: its apps where no
  // button has them, adding it to the chat beside, copying it, its Info, its
  // path, where it is, saving a copy, and the Mac's share menu.
  const fileRows = destinationsOf(
    linkMenuRows(
      "file",
      {
        ...FILE_SURFACES.tab,
        addsToChat: addToChat !== undefined,
        copiesItem: canCopy,
        copiesText: canCopy && hasTextToCopy(fileType),
        info: onInfo !== undefined,
        opensWith: !hasOpenButton,
        savesAs: fileActions.showDownload,
        shares: fileRowRuns.share !== undefined,
        showsInFileManager:
          fileActions.showReveal && fileRowRuns.showInFileManager !== undefined,
        showsInFiles: fileActions.showReveal,
      },
      { noun: "item", words: fileRowWords() },
    ),
    {
      ...(addToChat
        ? {
            addToChat: {
              run: () => {
                addToChat(hostPath);
              },
            },
          }
        : {}),
      ...(fileRowRuns.copy ? { copy: fileRowRuns.copy } : {}),
      copyItem: { run: () => void handleCopy(copyFile) },
      copyText: { run: () => void handleCopy(copyFileText) },
      ...(onInfo ? { info: { run: onInfo } } : {}),
      // Drawn by the rows themselves (`render` below).
      openWith: { run: () => {} },
      saveAs: { run: () => void handleDownload() },
      ...(fileRowRuns.share ? { share: fileRowRuns.share } : {}),
      ...(fileRowRuns.showInFileManager
        ? { showInFileManager: fileRowRuns.showInFileManager }
        : {}),
      showInFiles: {
        run: () => {
          handleRevealInFolder();
        },
      },
    },
  );

  const handleCopy = async (copy: (file: ViewerFile) => Promise<void>) => {
    try {
      await copy(file);
      // The menu is gone by now, so the toast says what was copied.
      toast.success("Copied", copiedFile(file.hostPath));
    } catch {
      // The copy has said so in a toast.
    }
  };

  // The view giving way writes what it holds first, so the one taking over
  // reads the file as it was left.
  const handleSourceChange = async (next: boolean) => {
    await flushFileWrites(hostPath);
    if (!next && onLeaveSource) {
      onLeaveSource();
    } else {
      setSourceChosen(next);
    }
  };

  const handleRevealInFolder = () => {
    void showInFolder(hostPath, { kind: "file" });
    // The folder opens as a tab of the window's own, which a viewer over the
    // window would stand in front of.
    if (hasFilesView()) {
      onClose?.();
    }
  };

  const viewer: ViewerEntry = showsSource
    ? SOURCE_VIEWER
    : readType === undefined
      ? READING_VIEWER
      : VIEWERS[fileType];
  const viewerContext: ViewerContext = {
    ...(atPage === undefined ? {} : { atPage }),
    ...(atTime === undefined ? {} : { atTime }),
    editable,
    fallback: (
      <FilePreviewFallback
        // Only consulted when the filename carries no recognizable extension,
        // where the type is all there is to go on: an image gets a picture
        // icon and everything else the generic binary one, rather than the
        // blank an absent stand-in leaves.
        fallbackExtension={fileType === "image" ? "jpg" : "bin"}
        file={file}
        filename={filename}
      />
    ),
    file,
    imageLoadError,
    onImageError: () => {
      setImageErrorUrl(url);
    },
    onMediaError: (fallbackExtension) => {
      setMediaLoadError(true);
      setMediaErrorType(fallbackExtension);
    },
    ...(page === undefined ? {} : { page }),
    autoPlay,
    playerTakesKeyboard,
    silent,
    wrapLines,
  };

  const rendered = viewer.render(viewerContext);

  const note = (
    <UpdatedNote ago={updated.ago} shown={updated.shown} turn={updated.turn} />
  );

  // Where the source was left from: the menu took the person here, and this
  // takes them back without a trip through it.
  const sourceChip = showsSource && (
    <ToolbarTooltip label={`Show ${richView}`}>
      <Button
        aria-label={`Leave the source and show the ${richView}`}
        className="h-7 gap-1 px-1.5 text-xs"
        onClick={() => {
          void handleSourceChange(false);
        }}
        size="sm"
        variant="ghost-muted"
      >
        <CodeIcon className="size-3.5" />
        Source
        <XIcon className="size-3" />
      </Button>
    </ToolbarTooltip>
  );

  // In the tab's row the menu comes first, right after the star, as it
  // acts on the file the path names.
  const actions = (
    <>
      {!isInRow && sourceChip}
      {onOpen && (
        <Button
          className={fileViewerHeaderActionClassName}
          onClick={onOpen}
          size="sm"
          variant="ghost"
        >
          Open
          {/* The press the folder and Quick Look answer with the same open. */}
          <span className="opacity-80">
            <ShortcutKeys accelerator="CmdOrCtrl+O" />
          </span>
        </Button>
      )}
      {hasOpenButton && (
        <OpenFileButton
          className={fileViewerHeaderActionClassName}
          control={openControl}
          file={file}
          iconClassName="size-4"
          size="sm"
          variant="ghost"
        />
      )}
      {showOverflowMenu && (
        <DropdownMenu onOpenChange={folded.onOpenChange}>
          <ToolbarTooltip label="More">
            <DropdownMenuTrigger asChild>
              <Button
                {...(isInRow ? folded.triggerProps : {})}
                aria-label="More actions"
                className={TOOLBAR_ICON_BUTTON_CLASSNAME}
                size="icon-sm"
                variant="ghost"
              >
                <DotsThreeOutlineVerticalIcon
                  className="size-4"
                  weight="fill"
                />
              </Button>
            </DropdownMenuTrigger>
          </ToolbarTooltip>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={folded.onCloseAutoFocus}
          >
            {isInRow && folded.items}
            {/* No key beside Info: while the file is being typed in, the
                key is the editor's. */}
            <LinkRowItems
              components={dropdownMenuComponents}
              destinations={fileRows}
              icons={{
                showInFiles: (
                  <ShowInFolderIcon className="size-4" kind="file" />
                ),
              }}
              render={{
                openWith: (
                  <OpenInAppMenuItems
                    menuComponents={dropdownMenuComponents}
                    target={{ hostPath }}
                  />
                ),
              }}
            />
            {canPrint && (
              <DropdownMenuItem
                onSelect={() => {
                  void printFile(hostPath);
                }}
              >
                <PrinterIcon className="size-4" />
                <span>Print…</span>
                {/* The file's tab answers the key; Quick Look does not. */}
                {isInRow && (
                  <DropdownMenuShortcut>
                    {formatAcceleratorText(
                      WINDOW_SHORTCUTS.printPage.accelerator,
                    )}
                  </DropdownMenuShortcut>
                )}
              </DropdownMenuItem>
            )}
            {page !== undefined && pageMenu !== undefined && !showsSource && (
              <>
                <DropdownMenuSeparator />
                {pageMenu}
              </>
            )}
            {hasHeaderMenuActions &&
              (richView !== undefined || showsFileText) && (
                <DropdownMenuSeparator />
              )}
            {richView !== undefined && (
              <DropdownMenuItem
                onClick={() => void handleSourceChange(!showsSource)}
              >
                {showsSource ? (
                  <ArrowUUpLeftIcon className="size-4" />
                ) : (
                  <CodeIcon className="size-4" />
                )}
                <span>{showsSource ? `Show ${richView}` : "Edit Source"}</span>
              </DropdownMenuItem>
            )}
            {showsFileText && (
              <DropdownMenuCheckboxItem
                checked={wrapLines}
                onCheckedChange={setWrapLines}
                // The menu would otherwise close on the first toggle, and
                // seeing the file rewrap is the whole point of the item.
                onSelect={(event) => {
                  event.preventDefault();
                }}
              >
                <ArrowElbowDownLeftIcon className="size-4" />
                <span>Wrap Lines</span>
              </DropdownMenuCheckboxItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {isInRow && sourceChip}
    </>
  );

  const rowEnds = nameInRow
    ? {
        claim: claimRow,
        lead: <FileRowName file={file} />,
        trail: onOpen && <OpenWordButton onOpen={onOpen} />,
      }
    : null;

  // After a picture's own home, which takes its keys.
  const homeProps = keyboardHome
    ? { "data-keyboard-home": "3", tabIndex: -1 }
    : {};
  return (
    <div
      className={cn(fileViewerClassName, className)}
      // The whole viewer is where its toolbar's find answers Cmd+F.
      data-find-surface
      // Read by a format's toolbar, which sits under the head when there is
      // one and stands alone as the first row when there is not.
      data-headless={isInRow || nameInRow || undefined}
    >
      {rowEnds ? (
        rowsUp === 0 && (
          <ViewerToolbar>
            {rowEnds.lead}
            <ViewerToolbarSpacer />
            {rowEnds.trail}
          </ViewerToolbar>
        )
      ) : actionsInto === undefined ? (
        <FileViewerHeader
          actions={actions}
          filename={filename}
          hostPath={hostPath}
          mimeType={mimeType}
          onClose={onClose}
          path={hostPath}
        />
      ) : (
        actionsInto &&
        createPortal(
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            {actionsTrail}
          </div>,
          actionsInto,
        )
      )}

      <OneFileWait>
        <ViewerRowEnds value={rowEnds}>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <ArrivingFile wait={arrival}>
              {arrival ? null : mediaLoadError ? (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <FilePreviewFallback
                    fallbackExtension={mediaErrorType}
                    file={file}
                    filename={filename}
                  />
                </div>
              ) : viewer.scrolls === "self" ? (
                // Viewers that scroll internally own the whole content area, so they
                // are not nested inside the shared scroll container. The content is
                // the file, so it is text; a viewer's own toolbar and rail say not.
                <div
                  className="relative flex min-h-0 flex-1 flex-col outline-none select-text"
                  onKeyDown={(event) => {
                    scrollFrameByKey(event.nativeEvent, event.currentTarget);
                  }}
                  {...homeProps}
                >
                  <UpdatedNoteContext value={markUpdated}>
                    {rendered}
                  </UpdatedNoteContext>
                  {note}
                </div>
              ) : (
                // The note sits beside the scroller rather than in it, so it stays
                // at the top of the view however far down the file is read.
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <div
                    className="relative min-h-0 flex-1 overflow-auto outline-none select-text scroll-fade-none"
                    ref={contentRef}
                    {...homeProps}
                  >
                    <UpdatedNoteContext value={markUpdated}>
                      {rendered}
                    </UpdatedNoteContext>
                  </div>
                  {note}
                </div>
              )}
            </ArrivingFile>
          </div>
        </ViewerRowEnds>
      </OneFileWait>
    </div>
  );
}

/**
 * Where a file is, at the start of its row in one row (`nameInRow`): its
 * mark and name, which drag the file out as a head's name does.
 */
function FileRowName({ file }: { file: ViewerFile }) {
  const dragProps = useFileDrag({ hostPath: file.hostPath });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "flex max-w-1/2 min-w-0 shrink items-center gap-1.5 pl-1.5 text-[13px] font-medium",
            dragProps.draggable && "cursor-grab active:cursor-grabbing",
          )}
          {...dragProps}
        >
          <FileMark
            className="size-4 shrink-0"
            hostPath={file.hostPath}
            name={file.filename}
          />
          <span className="min-w-0 truncate">{file.filename}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent
        className="wrap-break-word"
        collisionPadding={10}
        maxWidth="500px"
      >
        {file.hostPath}
      </TooltipContent>
    </Tooltip>
  );
}

/** Open as the outlined word that ends a row, with the key the folder opens it with too. */
function OpenWordButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      className={TOOLBAR_OUTLINED_BUTTON_CLASSNAME}
      onClick={onOpen}
      type="button"
    >
      Open
      <SoftKey>{formatAcceleratorText("CmdOrCtrl+O")}</SoftKey>
    </button>
  );
}

/**
 * A picture file, from its own bytes where the window draws them and as a PNG
 * of them where it can't, so an iPhone photo or a scan opens like any other.
 */
function PictureFileViewer({
  file,
  onError,
}: {
  file: ViewerFile;
  onError: () => void;
}) {
  const [asPng, setAsPng] = useState(() => isShownAsPng(file.filename));
  const pngUrl = pngUrlOf(file.url);
  return (
    <ImageViewer
      file={file}
      onError={() => {
        if (asPng || !pngUrl) {
          onError();
        } else {
          setAsPng(true);
        }
      }}
      {...(asPng && pngUrl ? { fullSizeUrl: pngUrl } : {})}
    />
  );
}

/**
 * A picture with no file behind it, a diagram or a pasted image, under the same
 * head a file has. What was opened may not be a picture at all (a composer's
 * pasted PDF has no path yet either), which gets the card a file would.
 */
export function PictureViewer({
  onClose,
  picture: { filename, mimeType, url },
}: {
  onClose: () => void;
  picture: { filename: string; mimeType?: string; url: string };
}) {
  const [failed, setFailed] = useState(false);
  const isImage =
    getFileType({ filename, ...(mimeType ? { mimeType } : {}) }) === "image" ||
    (!mimeType && !filename.includes("."));
  return (
    <div className={fileViewerClassName}>
      <FileViewerHeader filename={filename} onClose={onClose} path={filename} />
      <div className="relative min-h-0 flex-1">
        {isImage && !failed ? (
          <ImageViewer
            file={{ filename, url }}
            onError={() => {
              setFailed(true);
            }}
          />
        ) : (
          <div className="flex size-full items-center justify-center">
            <FilePreviewFallback
              {...(isImage ? { fallbackExtension: "jpg" } : {})}
              filename={filename}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A part of a message in Quick Look under its title. The panel only makes
 * room for it: the message draws it into `bodyRef`'s element.
 */
export function ContentViewer({
  bodyRef,
  onClose,
  title,
}: {
  bodyRef: (node: HTMLDivElement | null) => (() => void) | undefined;
  onClose: () => void;
  title: string;
}) {
  return (
    <div className={cn(fileViewerClassName, "min-h-0")}>
      <FileViewerHeader filename={title} onClose={onClose} path={title} />
      <div
        className="look-content-body @container/transcript min-h-0 flex-1 overflow-y-auto scroll-fade-y px-5 pb-5"
        data-transcript
        ref={bodyRef}
      />
    </div>
  );
}

/**
 * The file viewer's title row: the name on the left, the file's actions and the
 * close button on the right.
 *
 * Shared with the artifact panel's placeholder frame, which wears it while a
 * file is still being looked up. That is not a nicety: the two are on screen
 * back to back every time a file is opened, so any difference between them
 * reads as the name jumping the moment the viewer takes over.
 *
 * Where the format's viewer opens a toolbar, neither row carries a stroke, and
 * the file starts under the toolbar. The registry is asked rather than the tree,
 * so the answer holds from the first frame -- including in the placeholder,
 * which knows the path and nothing else yet.
 */
function FileViewerHeader({
  actions,
  filename,
  hostPath,
  mimeType,
  onClose,
  path,
}: {
  actions?: ReactNode;
  filename: string;
  // Absent while the panel is still resolving what it is about to show, where
  // there is no file to hand anyone yet.
  hostPath?: string;
  mimeType?: string;
  // Absent in a tab, where the tab strip owns closing. Present in Quick Look.
  onClose?: () => void;
  /** What the name stands for, in full: the path the tooltip says. */
  path: string;
}) {
  // The filename, not the viewer below it, is what drags the file out. Every
  // viewer's surface already answers to a gesture -- an image pans, a PDF and a
  // table select -- and the one row that is chrome in all of them is this one.
  const dragProps = useFileDrag(hostPath ? { hostPath } : undefined);

  return (
    // `h-10` matches `ViewerToolbar`, which some viewers render right below
    // this, so the two rows read as one band.
    <div
      className={cn(
        "@container flex h-10 min-w-0 shrink-0 items-center gap-2 px-2",
        !VIEWERS[getFileType({ filename, mimeType })].hasToolbar &&
          "viewer-chrome-stroke",
      )}
    >
      {/* The trigger is the filename, not the space it sits in: as a flex
          item it shrinks to the text it holds, so the tooltip is anchored
          under the name rather than under the middle of a header-wide box. */}
      <div className="flex min-w-0 flex-1 pl-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                "min-w-0 truncate text-xs font-medium",
                dragProps.draggable && "cursor-grab active:cursor-grabbing",
              )}
              {...dragProps}
            >
              {filename}
            </span>
          </TooltipTrigger>
          <TooltipContent
            className="wrap-break-word"
            collisionPadding={10}
            maxWidth="500px"
          >
            {path}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {actions}
        {onClose && (
          <Button
            className={TOOLBAR_ICON_BUTTON_CLASSNAME}
            onClick={onClose}
            size="icon-sm"
            variant="ghost"
          >
            <XIcon className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
