import { featuresAtom } from "@/client/atoms/features";
import { mimeTypeForFile } from "@/client/components/extend/file-system-kinds";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useTheme } from "@/client/components/theme-provider";
import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { useViewersFor } from "@/client/hooks/use-viewers";
import { rpcClient } from "@/client/rpc/client";
import { type DraftAttachment } from "@/shared/drafts";
import { extensionOf } from "@/shared/rendered-kinds";
import {
  type ViewerBarControl,
  ViewerBarControlsSchema,
} from "@/shared/viewer-bar";
import {
  VIEWER_READY_MS,
  VIEWER_THEME_TOKENS,
  viewerFrameUrl,
  type ViewerFilePayload,
  type ViewerHostContext,
  type ViewerInfo,
  type ViewerSaveRefusalReason,
  type ViewerSaveResult,
} from "@/shared/viewers";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "./ui/button";
import { ViewerBar } from "./viewer-bar";
import { InstrumentGlyph } from "./wordmark";

/**
 * A file shown through a viewer an agent wrote (`shared/viewers.ts`): the
 * viewer's HTML in a sandboxed frame filling the file's area, handed this
 * one file's bytes over a port, under the app's bar for it (`viewer-bar.tsx`),
 * which carries the controls the viewer sets. Everything around the area
 * (the row, the menu, find) stays the app's. A viewer that throws, or has not said it has
 * drawn within {@link VIEWER_READY_MS}, gives the area back: the file shows
 * as it would with no viewer, under a line saying what went wrong and a way
 * to have it fixed. A viewer that edits saves through the frame's port too,
 * only ever over the file it was handed, quietly: undo is the viewer's own.
 */

/**
 * What a chat is asked to change a viewer: the viewer and where it is, then
 * the problem where there is one, or room for the person to say what.
 */
export function viewerChangeRequest(
  viewer: Pick<ViewerInfo, "folder" | "name">,
  problem = "",
) {
  return `Change the ${viewer.name} viewer in ${viewer.folder}/: ${problem}`;
}

/** Where a viewer's page is. */
export function viewerPageHref(id: string) {
  return `/viewers/${encodeURIComponent(id)}`;
}

/** The app's theme as a viewer reads it: its tokens' values, as the window has them now. */
function hostContext(theme: "dark" | "light"): ViewerHostContext {
  const style = getComputedStyle(document.documentElement);
  return {
    displayMode: "tab",
    styles: {
      variables: Object.fromEntries(
        Object.entries(VIEWER_THEME_TOKENS).map(([name, source]) => [
          name,
          style.getPropertyValue(source).trim(),
        ]),
      ),
    },
    theme,
  };
}

async function readFile(file: ViewerFile): Promise<ViewerFilePayload> {
  const response = await fetch(file.url);
  if (!response.ok) {
    throw new Error(`The file could not be read (${String(response.status)})`);
  }
  const version = /[?&]version=([^&]*)/.exec(file.url)?.[1];
  const modified = Number(version);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    bytes,
    hash: await hashOf(bytes),
    ...(Number.isFinite(modified) ? { modified } : {}),
    name: file.filename,
  };
}

/** SHA-256 in hex, as a save names the version it changes (`viewer-saves.ts`). */
async function hashOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** Why the route refused a save, as the viewer is told it. */
function reasonOf(error: unknown): ViewerSaveRefusalReason {
  if (error instanceof ORPCError && error.code === "CHANGED") {
    return "changed";
  }
  if (error instanceof ORPCError && error.code === "NOT_ALLOWED") {
    return "not-allowed";
  }
  return "failed";
}

/**
 * Saves the bytes a viewer sent over the file its frame was handed. `keep`
 * is set until one of the frame's saves has gone through, and keeps what it
 * replaces.
 */
async function saveThroughViewer({
  base,
  bytes,
  file,
  keep,
  viewer,
}: {
  base: string;
  bytes: Uint8Array<ArrayBuffer>;
  file: ViewerFile;
  keep: boolean;
  viewer: ViewerInfo;
}): Promise<ViewerSaveResult> {
  return rpcClient.viewers.save.call({
    base,
    bytes: new Blob([bytes]),
    id: viewer.id,
    keep,
    path: file.hostPath,
  });
}

type Message = {
  error?: unknown;
  id?: number | string;
  jsonrpc?: string;
  method?: string;
  params?: unknown;
};

type Failure = { message?: string; reason: "error" | "slow"; stack?: string };

/**
 * The viewer's frame. Keyed by the caller on the viewer's id and version, so
 * a new version of the viewer loads afresh.
 */
export function ExtensionViewerFrame({
  editable,
  fallback,
  file,
  hasOwnView,
  onShowWithout,
  viewer,
}: {
  /** Whether the file may be changed where it is shown; a saved version may not. */
  editable: boolean;
  /** What shows if the viewer fails: the app's own view of the file, or its card where the app has none. */
  fallback: ReactNode;
  file: ViewerFile;
  /** Whether the app has a view of its own for the file's type. */
  hasOwnView: boolean;
  /** Shows the file without the viewer: the app's own view, or the file's card where it has none. */
  onShowWithout: () => void;
  viewer: ViewerInfo;
}) {
  const ask = useAskInNewChat();
  const appWindow = useContext(WindowContext);
  const viewers = useViewersFor(file.filename);
  const [barControls, setBarControls] = useState<ViewerBarControl[]>([]);
  const { resolvedTheme } = useTheme();
  const [src] = useState(() =>
    viewerFrameUrl({
      id: viewer.id,
      mode: "tab",
      theme: resolvedTheme,
      version: viewer.version,
    }),
  );
  const [port, setPort] = useState<MessagePort>();
  const [isReady, setIsReady] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  // Whether a save of this opening has gone through: until one has, each
  // save keeps a copy of what it replaces, so a refused first save still
  // leaves the next one to take it.
  const hasSaved = useRef(false);
  // Read by the port's handler, which outlives renders.
  const latest = useRef({
    canSave: editable && viewer.edits,
    file,
    isReady,
    theme: resolvedTheme,
    viewer,
  });
  useEffect(() => {
    latest.current = {
      canSave: editable && viewer.edits,
      file,
      isReady,
      theme: resolvedTheme,
      viewer,
    };
  });

  useEffect(() => {
    if (isReady || failure) {
      return;
    }
    const timer = setTimeout(() => {
      setFailure({ reason: "slow" });
    }, VIEWER_READY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [failure, isReady]);

  useEffect(() => {
    if (!port) {
      return;
    }
    const answer = (id: number | string, result: unknown) => {
      port.postMessage({ id, jsonrpc: "2.0", result });
    };
    const refuse = (
      id: number | string,
      message: string,
      reason?: ViewerSaveRefusalReason,
    ) => {
      port.postMessage({
        error: {
          code: -32_000,
          ...(reason === undefined ? {} : { data: { reason } }),
          message,
        },
        id,
        jsonrpc: "2.0",
      });
    };
    const take = ({ data }: MessageEvent<Message>) => {
      if (data.jsonrpc !== "2.0" || typeof data.method !== "string") {
        return;
      }
      const { id, method, params } = data;
      if (id !== undefined) {
        switch (method) {
          case "ui/initialize": {
            answer(id, {
              hostCapabilities: latest.current.canSave ? { save: {} } : {},
              hostContext: hostContext(latest.current.theme),
              hostInfo: { name: "Instrument" },
              protocolVersion: "2026-01-26",
            });
            return;
          }
          case "ui/file": {
            readFile(latest.current.file).then(
              (payload) => {
                answer(id, payload);
              },
              (error: unknown) => {
                refuse(id, String(error));
              },
            );
            return;
          }
          case "ui/bar": {
            const parsed = ViewerBarControlsSchema.safeParse(
              // What the frame sent, which may be anything.
              (params as { controls?: unknown } | undefined)?.controls,
            );
            if (!parsed.success) {
              refuse(id, `ui/bar: ${parsed.error.message}`);
              return;
            }
            setBarControls(parsed.data);
            answer(id, {});
            return;
          }
          case "ui/save": {
            // What the frame sent, which may be anything.
            const { base, bytes } = (params ?? {}) as {
              base?: unknown;
              bytes?: unknown;
            };
            const { canSave, file: shownFile, viewer: shown } = latest.current;
            if (!canSave) {
              refuse(
                id,
                shown.edits
                  ? "This file is open to read only"
                  : "This viewer can’t change files",
                "not-allowed",
              );
              return;
            }
            if (
              !(bytes instanceof Uint8Array) ||
              !(bytes.buffer instanceof ArrayBuffer) ||
              typeof base !== "string"
            ) {
              refuse(id, "ui/save takes { bytes, base }", "failed");
              return;
            }
            const keep = !hasSaved.current;
            saveThroughViewer({
              base,
              bytes: new Uint8Array(
                bytes.buffer,
                bytes.byteOffset,
                bytes.length,
              ),
              file: shownFile,
              keep,
              viewer: shown,
            }).then(
              (saved) => {
                hasSaved.current = true;
                answer(id, saved);
              },
              (error: unknown) => {
                refuse(
                  id,
                  error instanceof Error ? error.message : String(error),
                  reasonOf(error),
                );
              },
            );
            return;
          }
          default: {
            refuse(id, `Unknown method ${method}`);
            return;
          }
        }
      }
      if (method === "ui/notifications/initialized") {
        setIsReady(true);
      } else if (
        method === "ui/notifications/error" &&
        !latest.current.isReady
      ) {
        // What the frame sent, which may be anything.
        const { message, stack } = (params ?? {}) as {
          message?: unknown;
          stack?: unknown;
        };
        setFailure({
          ...(typeof message === "string" && message !== "" ? { message } : {}),
          ...(typeof stack === "string" && stack !== "" ? { stack } : {}),
          reason: "error",
        });
      }
    };
    port.addEventListener("message", take);
    port.start();
    return () => {
      port.removeEventListener("message", take);
    };
  }, [port]);

  // The theme follows the window's: the theme provider puts the theme's class
  // on the document, and the viewer is sent the tokens once it is there.
  useEffect(() => {
    if (!port) {
      return;
    }
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      port.postMessage({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: hostContext(root.classList.contains("dark") ? "dark" : "light"),
      });
    });
    observer.observe(root, { attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
    };
  }, [port]);

  // A write to the file reaches the viewer as the file again.
  const shownUrl = useRef(file.url);
  useEffect(() => {
    const before = shownUrl.current;
    if (!port || before === file.url) {
      return;
    }
    shownUrl.current = file.url;
    // The watch's first answer only adds a version to a URL that had none,
    // and is not a write.
    if (!/[?&]version=/.test(before)) {
      return;
    }
    readFile(file).then(
      (payload) => {
        port.postMessage({
          jsonrpc: "2.0",
          method: "ui/notifications/file",
          params: payload,
        });
      },
      () => {
        // The next write tries again.
      },
    );
  }, [file, port]);

  const head = (
    <ViewerBar
      controls={failure ? [] : barControls}
      hasOwnView={hasOwnView}
      onChoose={viewers.choose}
      onDetails={
        appWindow === null
          ? undefined
          : () => {
              appWindow.openScreen(viewerPageHref(viewer.id), {
                gesture: "newTab",
              });
            }
      }
      onImprove={
        ask &&
        (() => {
          ask(viewerChangeRequest(viewer));
        })
      }
      onPress={(press) => {
        port?.postMessage({
          jsonrpc: "2.0",
          method: "ui/notifications/bar",
          params: press,
        });
      }}
      viewer={viewer}
      viewers={viewers.on.length > 0 ? viewers.on : [viewer]}
    />
  );
  if (failure) {
    return (
      <div className="flex size-full flex-col">
        {head}
        <ViewerFailed
          failure={failure}
          fallback={fallback}
          file={file}
          hasOwnView={hasOwnView}
          onShowWithout={onShowWithout}
          viewer={viewer}
        />
      </div>
    );
  }
  return (
    <div className="flex size-full flex-col">
      {head}
      <iframe
        className="min-h-0 w-full flex-1 border-0"
        // Once its document has loaded, the bridge at its head takes one end of
        // a channel, and everything after goes over it.
        onLoad={(event) => {
          if (port) {
            return;
          }
          const channel = new MessageChannel();
          setPort(channel.port1);
          // The frame's origin is opaque, so none can be named here.
          event.currentTarget.contentWindow?.postMessage(null, "*", [
            channel.port2,
          ]);
        }}
        // Scripts run, with an opaque origin: the frame reaches nothing of the
        // app's, and the policy it is served with keeps it off the network.
        sandbox="allow-scripts"
        src={src}
        title={`${viewer.name} viewer`}
      />
    </div>
  );
}

/**
 * The area given back, under what went wrong: the app's own view of the
 * file's type, or the file's card where it has none.
 */
function ViewerFailed({
  failure,
  fallback,
  file,
  hasOwnView,
  onShowWithout,
  viewer,
}: {
  failure: Failure;
  fallback: ReactNode;
  file: ViewerFile;
  hasOwnView: boolean;
  /** Shows every file of the type without the viewer, as View With's Default or No Viewer does. */
  onShowWithout: () => void;
  viewer: ViewerInfo;
}) {
  const ask = useAskInNewChat();
  const why =
    failure.reason === "slow"
      ? `It didn’t finish drawing within ${String(VIEWER_READY_MS / 1000)} seconds.`
      : "It stopped with this error:";
  const words = viewerChangeRequest(
    viewer,
    [
      `make it show ${file.hostPath}.`,
      failure.reason === "slow"
        ? `It didn’t call instrument.ready() within ${String(VIEWER_READY_MS / 1000)} seconds.`
        : `It threw:\n${failure.stack ?? failure.message ?? "(no message)"}`,
    ].join("\n\n"),
  );
  const notice = (
    <>
      <p className="text-sm font-medium">
        The {viewer.name} viewer couldn’t show this file
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{why}</p>
      {failure.message && (
        <p className="mt-2 max-h-24 overflow-auto rounded-md bg-background p-2 font-mono text-xs break-words text-muted-foreground scroll-fade-none">
          {failure.message}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        {ask && (
          <Button
            onClick={() => {
              ask(words);
            }}
            size="sm"
          >
            Fix the viewer
          </Button>
        )}
        <Button onClick={onShowWithout} size="sm" variant="ghost">
          {hasOwnView ? "Switch to Default" : "Switch to No Viewer"}
        </Button>
      </div>
    </>
  );
  // The app's own view fills the area under the line; the card stands
  // under it in the middle.
  if (hasOwnView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border bg-muted/40 px-4 py-3">
          {notice}
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-auto scroll-fade-none">
          {fallback}
        </div>
      </div>
    );
  }
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 overflow-auto scroll-fade-y p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-muted/40 p-4">
        {notice}
      </div>
      {fallback}
    </div>
  );
}

/**
 * Opens a draft with the words in it beside the tab, and `attach` given to
 * its composer, or `undefined` outside the app window.
 */
function useAskInNewChat() {
  const appWindow = useContext(WindowContext);
  const from = useGroupTab()?.id;
  if (!appWindow) {
    return;
  }
  return (words: string, attach?: DraftAttachment[]) => {
    appWindow.ask(words, { ...(attach ? { attach } : {}), from });
  };
}

/** What a chat is asked when the person asks for a viewer of `filename`'s type. */
function makeViewerRequest(filename: string) {
  return `Make a viewer for .${extensionOf(filename)} files like ${filename}.`;
}

/**
 * Asks for a viewer of the file's type: a chat beside the file with the
 * request typed and the file attached, for the person to send. `undefined`
 * outside the app window.
 */
export function useMakeViewer(file: ViewerFile) {
  const ask = useAskInNewChat();
  // What the disk says of the file, which the file's card has already read.
  const { data } = useQuery(
    rpcClient.workspace.computer.describe.queryOptions({
      input: { id: WINDOW_ID, paths: [file.hostPath] },
    }),
  );
  const facts = data?.[0];
  if (!ask) {
    return;
  }
  return () => {
    ask(makeViewerRequest(file.filename), [
      {
        kind: "file",
        mediaType: facts?.mimeType ?? mimeTypeForFile({ name: file.filename }),
        name: file.filename,
        path: file.hostPath,
        size: facts?.size ?? 0,
      },
    ]);
  };
}

/**
 * Set around a file's card while {@link MakeViewerOffer} has one to make: the
 * offer, which the card shows in its facts column in place of its line that
 * no app opens the file.
 */
export const MakeViewerOfferContext = createContext<ReactNode>(undefined);

/**
 * A file nothing in the app can show: its card, and in it, where the
 * Developer flag Viewers is on, a way to have a viewer made for its type,
 * which opens a chat beside the file with the request typed in its box.
 */
export function MakeViewerOffer({
  card,
  file,
}: {
  card: ReactNode;
  file: ViewerFile;
}) {
  const { filename } = file;
  const isOn = useAtomValue(featuresAtom).viewers;
  const makeViewer = useMakeViewer(file);
  // Where one is there and the person picked No Viewer, View With has it.
  const hasViewer = useViewersFor(filename).on.length > 0;
  if (!isOn || !makeViewer || hasViewer || extensionOf(filename) === "") {
    return card;
  }
  return (
    <MakeViewerOfferContext
      value={
        <div className="flex flex-col items-center gap-3 @[480px]/file-card:items-start">
          <p className="text-[15px] text-foreground">
            Instrument can make a viewer so {filename} opens right here.
          </p>
          <Button onClick={makeViewer} size="sm" variant="brand">
            <InstrumentGlyph size={14} />
            Make a viewer
          </Button>
        </div>
      }
    >
      {card}
    </MakeViewerOfferContext>
  );
}
