import { aboutFile, fileLine } from "@/client/components/toast-leads";
import { AgentFilesBlock } from "@/client/components/agent-files-block";
import "@milkdown/crepe/theme/common/style.css";

import "./markdown-editor.css";

import { FileLoading } from "@/client/components/file-loading";
import { MarkdownDocument } from "@/client/components/markdown-outline";
import { MarkdownChatContext } from "@/client/components/markdown-chat-context";
import { MermaidDiagram } from "@/client/components/mermaid-diagram";
import {
  ReadOnlyNote,
  UNSAVEABLE_TEXT_NOTE,
} from "@/client/components/read-only-note";
import { MessageCard } from "@/client/components/message-card";
import { SaveFailedPill } from "@/client/components/save-failed-pill";
import { UpdatedPill } from "@/client/components/updated-pill";
import { useAskMarks } from "@/client/components/window/ask-marks";
import { WindowContext } from "@/client/components/window/context";
import { linesLabel } from "@/client/components/window/staged-asks";
import { useAskCard } from "@/client/components/window/use-ask-card";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import {
  fetchedImageSrc,
  useFileImageKinds,
} from "@/client/hooks/use-file-image-kinds";
import { getComputerFileAddress } from "@/client/lib/computer-file-url";
import { type ImageSourceKind } from "@/client/lib/image-policy";
import { fileUrlOf, hostPathOfFileUrl } from "@/shared/file-url";
import {
  type SaveStatus,
  useOpenedFile,
  usePullOnDiskChange,
  useSessionOnFile,
} from "@/client/lib/live-file";
import { isMermaidLanguage } from "@/client/lib/mermaid";
import { rpcClient } from "@/client/rpc/client";
import { splitFrontMatter } from "@instrument-org/shared";
import {
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  parseMessage,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useMarkUpdated } from "@/client/components/updated-note";
import { createPortal } from "react-dom";
import { toast } from "@/client/lib/toast";

import {
  createEditorSession,
  type EditorSession,
  type ExternalChange,
} from "./editor-session";
import { FrontMatter } from "../front-matter";
import { splitFences } from "./front-matter";
import { FrontMatterCard } from "./front-matter-card";
import { openSourcePopover } from "./html-render";
import { closeFloatsOf } from "./placement";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { scrollParentOf } from "./toolbar-fit";

/** The headings that are the document's, not the editor's own menus. */
const HEADING_SELECTOR = ".ProseMirror > :is(h1, h2, h3, h4, h5, h6)";

interface Fence {
  content: string;
  createdAt: number;
  id: number;
  language: string;
}

type Offscreen = "above" | "below" | null;

declare global {
  interface Window {
    /** Each open editor's session by path, for the invariant check to drive in development. */
    __markdownEditors?: Record<string, EditorSession>;
  }
}

/**
 * A Markdown file open as a live document: edited in place, saved as it is
 * typed, and following the file as the agent writes it.
 *
 * What the file says on disk stays the person's and the agent's: blocks nobody
 * touched are written back byte for byte (see doc-sync.ts), so opening a file
 * here never rewrites it. An agent's write merges in around the caret and
 * lights up the blocks it changed; off screen, a pill says which way.
 *
 * A message document (front matter with `message:`) wears the message card's
 * chrome around the editor: its kind, who it is to and its subject, editable
 * and written back into the front matter, and the card's Copy and Send.
 *
 * A `hostPath` that changes is the file renamed or moved, and the editor goes
 * on as it was.
 */
export function MarkdownEditor({
  hostPath,
  readOnly = false,
}: {
  hostPath: string;
  /** Shows the file without editing it, as a look at it or a past version of it. */
  readOnly?: boolean;
}) {
  const initial = useOpenedFile(hostPath);
  // Set once the file on disk changes to an encoding the app only reads.
  const [unsaveable, setUnsaveable] = useState(false);
  // By the mark the file had as it opened, which goes with it as it moves.
  const kindsNow = useFileImageKinds(hostPath, { relative: true });
  const [imageKinds, setImageKinds] = useState(kindsNow);
  if (!imageKinds && kindsNow) {
    setImageKinds(kindsNow);
  }

  if (initial.error) {
    return (
      <div className="p-8 text-sm text-destructive">
        {initial.error.message}
      </div>
    );
  }
  if (!initial.data || !imageKinds) {
    return <FileLoading />;
  }
  // A file in an encoding the app only reads is shown as it is, and says so.
  const canSave = initial.data.saveable && !unsaveable;
  const document = (
    <LiveDocument
      hostPath={hostPath}
      imageKinds={imageKinds}
      initial={initial.data}
      // Started over read-only once the file turns out not to be saveable.
      key={String(readOnly || !canSave)}
      onUnsaveable={() => {
        setUnsaveable(true);
      }}
      readOnly={readOnly || !canSave}
    />
  );
  return canSave || readOnly ? (
    document
  ) : (
    <div className="flex size-full min-h-0 flex-col">
      <ReadOnlyNote>{UNSAVEABLE_TEXT_NOTE}</ReadOnlyNote>
      <div className="relative min-h-0 flex-1">{document}</div>
    </div>
  );
}

/** Opens a fence's source in a popover and writes the edit back into its code block. */
function editFenceSource(
  session: EditorSession | null,
  fence: Fence,
  element: HTMLElement,
  anchor: HTMLElement,
) {
  if (!session) {
    return;
  }
  const view = session.view();
  const findBlock = () => {
    let pos: number;
    try {
      pos = view.posAtDOM(element, 0);
    } catch {
      return null;
    }
    const $pos = view.state.doc.resolve(pos);
    for (let depth = $pos.depth; depth >= 0; depth--) {
      if ($pos.node(depth).type.name === "code_block") {
        return depth === 0 ? null : $pos.before(depth);
      }
    }
    for (const at of [pos - 1, pos]) {
      if (at >= 0 && view.state.doc.nodeAt(at)?.type.name === "code_block") {
        return at;
      }
    }
    return null;
  };
  const at = findBlock();
  const node = at === null ? null : view.state.doc.nodeAt(at);
  if (at === null || !node) {
    return;
  }
  openSourcePopover(
    anchor,
    node.textContent,
    (next) => {
      const where = findBlock() ?? at;
      const current = view.state.doc.nodeAt(where);
      if (current?.type.name !== "code_block") {
        return;
      }
      view.dispatch(
        view.state.tr.replaceWith(
          where + 1,
          where + current.nodeSize - 1,
          next ? view.state.schema.text(next) : [],
        ),
      );
    },
    {
      title:
        fence.language === AGENT_FILES_LANGUAGE
          ? "Files"
          : fence.language === AGENT_MESSAGE_LANGUAGE
            ? "Message"
            : "Diagram",
    },
  );
}

/** A handle on each open editor for the invariant check to drive, in development. */
function exposeForTests(hostPath: string, session: EditorSession) {
  window.__markdownEditors ??= {};
  window.__markdownEditors[hostPath] = session;
}

/**
 * A fence Studio draws as something else, drawn the same way in the editor:
 * a message as its card, files as their grid, a diagram as the diagram.
 * The block's own "Edit" shows the fence's source; the pencil here edits it
 * in a popover without leaving the drawing.
 */
function FenceView({
  content,
  language,
  onEditSource,
}: {
  content: string;
  language: string;
  /** Opens the fence's source to edit; none in a file shown read-only. */
  onEditSource: ((anchor: HTMLElement) => void) | undefined;
}) {
  // A files fence names paths as the conversation sees them; the window's
  // reach is what can place them on this computer.
  const appWindow = useContext(WindowContext);
  return (
    <MarkdownChatContext value={{ chatId: appWindow ? WINDOW_ID : undefined }}>
      <div className="group/fence relative">
        {language === AGENT_MESSAGE_LANGUAGE ? (
          <MessageCard message={parseMessage(content)} />
        ) : language === AGENT_FILES_LANGUAGE ? (
          <AgentFilesBlock content={content} />
        ) : (
          <MermaidDiagram code={content} language={language} />
        )}
        {onEditSource && (
          <button
            className="absolute top-2 right-2 rounded-md bg-popover px-2 py-0.5 text-xs text-muted-foreground opacity-0 shadow-float-sm group-hover/fence:opacity-100 hover:text-foreground"
            onClick={(event) => {
              onEditSource(event.currentTarget);
            }}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            type="button"
          >
            Edit source
          </button>
        )}
      </div>
    </MarkdownChatContext>
  );
}

function LiveDocument({
  hostPath,
  imageKinds,
  initial,
  onUnsaveable,
  readOnly,
}: {
  hostPath: string;
  /** Where the file's images may point, by its download mark (`fileImageKinds`). */
  imageKinds: readonly ImageSourceKind[];
  initial: { content: string; version: string };
  /** The file on disk turned out to be in an encoding the app only reads. */
  onUnsaveable: () => void;
  /** Shows the file without editing it (`EditorSessionOptions.readOnly`). */
  readOnly: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<EditorSession | null>(null);
  // Until the editor is up, its root is empty, so the document marks itself
  // as still loading the way `FileLoading` does.
  const [isStarting, setStarting] = useState(true);
  const [fm, setFm] = useState(() => splitFrontMatter(initial.content).fm);
  // Bumped when the front matter changes on disk rather than in the card, so
  // the card redraws from it.
  const [fmRevision, setFmRevision] = useState(0);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [fences, setFences] = useState<Fence[]>([]);
  // Where each fence is drawn, by its id, once the code block has put the
  // element in the document.
  const [targets, setTargets] = useState<Map<number, HTMLElement>>(new Map());
  const [offscreen, setOffscreen] = useState<Offscreen>(null);
  const changedRef = useRef<HTMLElement | null>(null);
  const { begin, card } = useAskCard(hostPath);
  const { mark } = useAskMarks(hostPath, session);
  const askRef = useRef({ begin, mark });
  const gesturesFor = useGesturesFor();
  const gesturesRef = useRef(gesturesFor);
  useLayoutEffect(() => {
    askRef.current = { begin, mark };
    gesturesRef.current = gesturesFor;
  });

  const isShown = useIsActiveTab();
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !isShown) {
      return;
    }
    return () => {
      closeFloatsOf(root);
    };
  }, [isShown]);
  useSessionOnFile(hostPath, session);
  const modifiedAt = usePullOnDiskChange(hostPath, session);
  const hostPathNow = useEffectEvent(() => hostPath);

  /** Which way a change the agent made lies, when it is out of view. */
  const noteChange = useEffectEvent((change: ExternalChange) => {
    changedRef.current = change.element;
    if (change.keptYours) {
      toast("Kept your version", {
        ...aboutFile({ path: hostPathNow() }),
        description: change.result,
      });
    }
    const element = change.element;
    const scroller = rootRef.current ? scrollParentOf(rootRef.current) : null;
    if (!element || !scroller) {
      return;
    }
    const box = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    setOffscreen(
      box.top > view.bottom - 24
        ? "below"
        : box.bottom < view.top + 24
          ? "above"
          : null,
    );
  });

  // Off the session's own deps, so saying the file was updated never starts
  // the editor over.
  const markUpdated = useMarkUpdated();
  const onUpdated = useEffectEvent(() => {
    markUpdated(modifiedAt);
  });

  const startSession = useEffectEvent(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    let live = true;
    let fenceId = 0;
    const findImage = imageFinder(hostPathNow);
    const created = createEditorSession({
      hostPath,
      initial,
      onAsk: ({ block, from, lines, quote, rect, to }) => {
        const where = lines ? linesLabel(lines) : "selected text";
        askRef.current.begin({
          excerpt: quote,
          onStaged: (id) => {
            askRef.current.mark(id, from, to, quote);
          },
          reference: { getBoundingClientRect: () => rect },
          target: block ? `${block} · ${where}` : where,
        });
      },
      onExternalChange: (change) => {
        noteChange(change);
        onUpdated();
      },
      onOpenLink: (target, place) => {
        const gestures = gesturesRef.current(target);
        (place === "behind"
          ? gestures.separate
          : place === "inFront"
            ? gestures.inFront
            : gestures.primary
        )?.run();
      },
      onFrontMatter: (next) => {
        setFm(next);
        setFmRevision((n) => n + 1);
      },
      onStatus: (next, detail, isTold) => {
        setStatus(next);
        if (next === "error" && !isTold) {
          toast.error("Couldn’t save your changes", {
            cause: detail,
            line: fileLine({ path: hostPathNow() }),
          });
        }
      },
      renderFence: (language, content) => {
        if (
          language !== AGENT_MESSAGE_LANGUAGE &&
          language !== AGENT_FILES_LANGUAGE &&
          !isMermaidLanguage(language)
        ) {
          return null;
        }
        // The code block copies a preview in as markup, so what it gets is
        // an empty element to find again; React draws into it once it is up.
        fenceId += 1;
        const id = fenceId;
        setFences((current) => [
          ...current,
          { content, createdAt: Date.now(), id, language },
        ]);
        return `<div class="md-fence" data-fence-id="${id}"></div>`;
      },
      onUnsaveable,
      readOnly,
      // A web image the file's kinds take is fetched by main.
      findImageSrc: (src) =>
        fetchedImageSrc(src, { hostPath: hostPathNow(), kinds: imageKinds }) ??
        findImage(src),
      resolveSrc: (src) =>
        fetchedImageSrc(src, { hostPath: hostPathNow(), kinds: imageKinds }) ??
        resolveImageSrc(src, folderPrefixOf(hostPathNow())),
      root,
    });
    void created.then(
      (next) => {
        if (live) {
          setSession(next);
          setStarting(false);
        } else {
          void next.destroy();
        }
      },
      (error: unknown) => {
        setStarting(false);
        toast.error("Couldn’t open the editor", { cause: error });
      },
    );
    return () => {
      live = false;
      void created.then((next) => next.destroy());
    };
  });
  // The session is the file's for the component's life, wherever it moves.
  useEffect(() => startSession(), []);
  useEffect(() => {
    if (session && import.meta.env.DEV) {
      exposeForTests(hostPath, session);
    }
  }, [hostPath, session]);

  // Finds the elements the code blocks made for their fences. A block's
  // preview is drawn afresh on every edit; the fences it replaced have left
  // the document and are dropped.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    let frame = 0;
    const scan = () => {
      frame = 0;
      const next = new Map<number, HTMLElement>();
      for (const element of root.querySelectorAll<HTMLElement>(
        ".md-fence[data-fence-id]",
      )) {
        next.set(Number(element.dataset.fenceId), element);
      }
      setTargets((current) =>
        current.size === next.size &&
        [...next].every(([id, element]) => current.get(id) === element)
          ? current
          : next,
      );
      const now = Date.now();
      setFences((current) => {
        const kept = current.filter(
          (fence) => next.has(fence.id) || now - fence.createdAt < 2000,
        );
        return kept.length === current.length ? current : kept;
      });
    };
    const observer = new MutationObserver(() => {
      if (frame === 0) {
        frame = requestAnimationFrame(scan);
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  // The pill goes once the change is in view, however it got there.
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root ? scrollParentOf(root) : null;
    if (!offscreen || !scroller) {
      return;
    }
    const onScroll = () => {
      const element = changedRef.current;
      if (!element?.isConnected) {
        setOffscreen(null);
        return;
      }
      const box = element.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      if (box.bottom > view.top && box.top < view.bottom) {
        setOffscreen(null);
      }
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [offscreen]);

  const editFrontMatter = (next: string) => {
    setFm(next);
    session?.setFrontMatter(next);
  };

  return (
    <MarkdownDocument headingSelector={HEADING_SELECTOR}>
      <div
        // The left gutter holds each block's + and drag handle, which sit
        // outside the text; any narrower and they spill over whatever is
        // beside the document, such as a file tree. A pane with the room
        // gives the right side the same, so the page stands in its middle.
        className="pt-10 pr-8 pb-24 pl-14 @xl/markdown:pr-14 @3xl/markdown:pt-16"
      >
        <div
          // A document keeps to a measure, a line of about 85 characters in
          // its type however wide the pane is.
          className="mx-auto max-w-2xl"
        >
          {fm &&
            (readOnly ? (
              <FrontMatter source={splitFences(fm).inner} />
            ) : (
              <FrontMatterCard
                fm={fm}
                key={fmRevision}
                onChange={editFrontMatter}
              />
            ))}
          <div className="md-editor" data-status={status} ref={rootRef} />
          {isStarting && <span data-file-loading="quiet" hidden />}
        </div>
      </div>
      {(offscreen || status === "error") && (
        <div className="pointer-events-none sticky bottom-7 flex flex-wrap justify-center gap-2">
          {status === "error" && (
            <SaveFailedPill
              onRetry={() => {
                session?.retrySave();
              }}
            />
          )}
          {offscreen && (
            <UpdatedPill
              direction={offscreen}
              onClick={() => {
                changedRef.current?.scrollIntoView({
                  behavior: "smooth",
                  block: "center",
                });
                setOffscreen(null);
              }}
            />
          )}
        </div>
      )}
      {fences.map((fence) => {
        const element = targets.get(fence.id);
        return element
          ? createPortal(
              <FenceView
                content={fence.content}
                language={fence.language}
                onEditSource={
                  readOnly
                    ? undefined
                    : (anchor) => {
                        editFenceSource(session, fence, element, anchor);
                      }
                }
              />,
              element,
              String(fence.id),
            )
          : null;
      })}
      {card}
    </MarkdownDocument>
  );
}

/**
 * An image's address as the editor loads it: a path in the file is relative
 * to the file's folder and read from this computer; a `data:` image is its
 * own bytes. Any other address draws nothing here: a web image the file may
 * show is resolved before this (`fetchedImageSrc`), and one it may not stands
 * as a chip (`blocked-image.ts`).
 */
function resolveImageSrc(src: string, folder: string): string {
  if (!src) {
    return "";
  }
  if (/^data:image\//i.test(src)) {
    return src;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) {
    return "";
  }
  let path: string | undefined = src;
  if (!src.startsWith("/")) {
    try {
      path = hostPathOfFileUrl(new URL(src, `${fileUrlOf(folder)}/`).href);
    } catch {
      path = undefined;
    }
  }
  return path === undefined ? "" : getComputerFileAddress(path);
}

/** The folder a file is in, up to and including its last separator. */
function folderPrefixOf(hostPath: string): string {
  return hostPath.replace(/[^/\\]*$/, "");
}

/** How long the editor keeps where it found an image, so one in a paragraph being typed in is not looked for on every key. */
const IMAGE_FOUND_MS = 3000;

/**
 * An image's address as `resolveImageSrc` has it, except that a path is
 * looked for by the main process, which also looks around the file's
 * Obsidian vault the way Obsidian does (`files.findImage`). `hostPathNow` is
 * where the file is as each is looked for.
 */
function imageFinder(
  hostPathNow: () => string,
): (src: string) => Promise<string> | string {
  const found = new Map<
    string,
    { at: number; from: string; url: Promise<string> }
  >();
  return (src) => {
    const hostPath = hostPathNow();
    const resolved = resolveImageSrc(src, folderPrefixOf(hostPath));
    const path = resolved && !/^data:/i.test(src) ? pathOfSrc(src) : "";
    if (!path) {
      return resolved;
    }
    const kept = found.get(src);
    if (kept?.from === hostPath && Date.now() - kept.at < IMAGE_FOUND_MS) {
      return kept.url;
    }
    const url = rpcClient.files.findImage
      .call({ file: hostPath, src: path })
      .then(
        (image) => getComputerFileAddress(image.path),
        () => resolved,
      );
    found.set(src, { at: Date.now(), from: hostPath, url });
    return url;
  };
}

/** The path an image's address names, decoded, without a query or a fragment. */
function pathOfSrc(src: string): string {
  const path = src.replace(/[?#].*$/, "");
  try {
    return decodeURIComponent(path);
  } catch {
    // Written unescaped, as it is.
    return path;
  }
}
