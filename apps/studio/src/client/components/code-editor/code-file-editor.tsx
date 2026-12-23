import { FileLead, fileLine } from "@/client/components/toast-leads";
import "./code-editor.css";

import { FileLoading } from "@/client/components/file-loading";
import {
  ReadOnlyNote,
  UNSAVEABLE_TEXT_NOTE,
} from "@/client/components/read-only-note";
import { SaveFailedPill } from "@/client/components/save-failed-pill";
import { UpdatedPill } from "@/client/components/updated-pill";
import { useAskMarks } from "@/client/components/window/ask-marks";
import { linesLabel } from "@/client/components/window/staged-asks";
import { useAskCard } from "@/client/components/window/use-ask-card";
import { useFindTarget } from "@/client/hooks/use-find-target";
import { registerFileFlush } from "@/client/lib/file-flush";
import { type SaveStatus, usePullOnDiskChange } from "@/client/lib/live-file";
import { rpcClient } from "@/client/rpc/client";
import { findNext, findPrevious, openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { useQuery } from "@tanstack/react-query";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useMarkUpdated } from "@/client/components/updated-note";
import { toast } from "@/client/lib/toast";

import { type CodeFind } from "./code-find";
import { CodeFindCard } from "./code-find-card";
import { CodeFindMarks } from "./code-find-marks";
import {
  type CodeExternalChange,
  type CodeSession,
  createCodeSession,
} from "./code-session";
import { readOnlyReason } from "./text-sync";

type Offscreen = "above" | "below" | null;

declare global {
  interface Window {
    /** Each open editor's session by path, for checks to drive in development. */
    __codeEditors?: Map<string, CodeSession>;
  }
}

/**
 * A code or plain text file open as a live document: edited in place, saved
 * as it is typed, and following the file as the agent writes it.
 *
 * Opening a file never rewrites it: nothing is saved until something is
 * typed, and what is saved keeps the file's line breaks, byte order mark and
 * final newline, or its lack of one. An agent's write merges in around the
 * caret without entering undo and lights up the lines it changed; off screen,
 * a pill says which way. A file too large or too long in the line to edit
 * well, or one that is not text, is shown read only with a note saying why.
 */
export function CodeFileEditor({
  filename,
  hostPath,
  variant,
  wrapLines,
}: {
  filename: string;
  hostPath: string;
  variant: "code" | "text";
  wrapLines: boolean;
}) {
  const initial = useQuery({
    ...rpcClient.files.read.queryOptions({ input: { path: hostPath } }),
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  // Another view of the file may have just left its own read in the cache,
  // from before it saved; the document starts from a read of this mount's.
  if (initial.isLoading || !initial.isFetchedAfterMount) {
    return <FileLoading />;
  }
  if (initial.error || !initial.data) {
    return (
      <div className="p-8 text-sm text-destructive">
        {initial.error?.message ?? "Couldn’t read the file"}
      </div>
    );
  }
  return (
    <LiveCodeDocument
      filename={filename}
      hostPath={hostPath}
      initial={initial.data}
      variant={variant}
      wrapLines={wrapLines}
    />
  );
}

/** A handle on each open editor for checks to drive, in development. */
function exposeForTests(hostPath: string, session: CodeSession | null) {
  window.__codeEditors ??= new Map();
  if (session) {
    window.__codeEditors.set(hostPath, session);
  } else {
    window.__codeEditors.delete(hostPath);
  }
}

function LiveCodeDocument({
  filename,
  hostPath,
  initial,
  variant,
  wrapLines,
}: {
  filename: string;
  hostPath: string;
  initial: { content: string; saveable: boolean; version: string };
  variant: "code" | "text";
  wrapLines: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<CodeSession | null>(null);
  // The find card's place in the editor, and the find while it is open.
  const [findHost] = useState(() => document.createElement("div"));
  const [find, setFind] = useState<CodeFind | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [offscreen, setOffscreen] = useState<Offscreen>(null);
  const [readOnly, setReadOnly] = useState(() =>
    initial.saveable ? readOnlyReason(initial.content) : UNSAVEABLE_TEXT_NOTE,
  );
  const changedAt = useRef(0);
  const { begin, card } = useAskCard(hostPath);
  const { mark } = useAskMarks(hostPath, session);
  const askRef = useRef({ begin, mark });
  useLayoutEffect(() => {
    askRef.current = { begin, mark };
  });

  const modifiedAt = usePullOnDiskChange(hostPath, session);
  // The editor's own keymap answers ⌘F and ⌘G with the caret in it; this is
  // the same card and the same steps for a press anywhere else in the viewer.
  useFindTarget({
    anchor: rootRef,
    findAgain: (forward) => {
      if (session) {
        (forward ? findNext : findPrevious)(session.view);
      }
    },
    openFind: () => {
      if (session) {
        openSearchPanel(session.view);
      }
    },
  });

  useEffect(() => {
    session?.setWrapLines(wrapLines);
  }, [session, wrapLines]);

  // Off the session's own deps, so saying the file was updated never starts
  // the editor over.
  const markUpdated = useMarkUpdated();
  const onUpdated = useEffectEvent(() => {
    markUpdated(modifiedAt);
  });

  const startSession = useEffectEvent(() => {
    const parent = rootRef.current;
    if (!parent) {
      return;
    }
    const created = createCodeSession({
      filename,
      findHost,
      hostPath,
      initial,
      onAsk: ({ from, lines, quote, rect, to }) => {
        askRef.current.begin({
          excerpt: quote,
          onStaged: (id) => {
            askRef.current.mark(id, from, to, quote);
          },
          reference: { getBoundingClientRect: () => rect },
          target: linesLabel(lines),
        });
      },
      onFind: setFind,
      onExternalChange: (change: CodeExternalChange) => {
        changedAt.current = change.at;
        onUpdated();
        if (change.overlapped) {
          toast("Kept both edits", {
            description: `You and Instrument changed the same lines of ${filename}.`,
            lead: <FileLead path={hostPath} />,
          });
        }
        // Measured once the editor has laid the change out.
        created.view.requestMeasure({
          read: (view) => offscreenOf(view, change.at),
          write: setOffscreen,
        });
      },
      onStatus: (next, detail) => {
        setStatus(next);
        if (next === "error") {
          toast.error("Couldn’t save your changes", {
            cause: detail,
            line: fileLine({ path: hostPath }),
          });
        }
      },
      onUnsaveable: () => {
        setReadOnly(UNSAVEABLE_TEXT_NOTE);
      },
      parent,
      readOnly: readOnly !== null,
      variant,
      wrapLines,
    });
    setSession(created);
    const unregister = registerFileFlush(hostPath, created.flush);
    if (import.meta.env.DEV) {
      exposeForTests(hostPath, created);
    }
    return () => {
      unregister();
      if (import.meta.env.DEV) {
        exposeForTests(hostPath, null);
      }
      void created.destroy();
    };
  });
  // The session is the file's for the component's life; the caller keys the
  // component on the path.
  useEffect(() => startSession(), []);

  // The pill goes once the change is in view, however it got there.
  useEffect(() => {
    if (!offscreen || !session) {
      return;
    }
    const scroller = session.view.scrollDOM;
    const onScroll = () => {
      if (offscreenOf(session.view, changedAt.current) === null) {
        setOffscreen(null);
      }
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [offscreen, session]);

  return (
    <div className="flex size-full min-h-0 flex-col">
      {readOnly && <ReadOnlyNote>{readOnly}</ReadOnlyNote>}
      <div
        className="code-editor min-h-0 flex-1"
        data-status={status}
        data-variant={variant}
      >
        <div className="h-full" ref={rootRef} />
        {session &&
          find &&
          createPortal(
            <CodeFindCard find={find} view={session.view} />,
            findHost,
          )}
        {session &&
          find &&
          createPortal(
            <CodeFindMarks find={find} view={session.view} />,
            session.view.dom,
          )}
        {(offscreen || status === "error") && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-wrap justify-center gap-2">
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
                  session?.view.dispatch({
                    effects: EditorView.scrollIntoView(changedAt.current, {
                      y: "center",
                    }),
                  });
                  setOffscreen(null);
                }}
              />
            )}
          </div>
        )}
      </div>
      {card}
    </div>
  );
}

/** Which way a position lies from what the editor shows, or null when it is in view. */
function offscreenOf(view: EditorView, at: number): Offscreen {
  const block = view.lineBlockAt(Math.min(at, view.state.doc.length));
  const top = view.documentTop + block.top * view.scaleY;
  const bottom = view.documentTop + block.bottom * view.scaleY;
  const box = view.scrollDOM.getBoundingClientRect();
  if (top > box.bottom - 12) {
    return "below";
  }
  if (bottom < box.top + 12) {
    return "above";
  }
  return null;
}
