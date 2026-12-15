import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useTheme } from "@/client/components/theme-provider";
import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { toast, spokenMessage } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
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
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";

import { Button } from "./ui/button";

/**
 * A file shown through a viewer an agent wrote (`shared/viewers.ts`): the
 * viewer's HTML in a sandboxed frame filling the file's area, handed this
 * one file's bytes over a port. Everything around the area (the row, the
 * menu, find) stays the app's. A viewer that throws, or has not said it has
 * drawn within {@link VIEWER_READY_MS}, gives the area back: the file shows
 * as it would with no viewer, under a line saying what went wrong and a way
 * to have it fixed. A viewer that edits saves through the frame's port too,
 * only ever over the file it was handed, each save said in a toast with
 * Undo.
 */

const VIEWERS_POLL_MS = 3000;

/** The viewers for a file's type: the one turned on, and those that are not and were not put off with Not now. */
export function useViewersFor(
  filename: string,
  { skip = false }: { skip?: boolean } = {},
) {
  const extension = extensionOf(filename);
  const notNow = useAtomValue(notNowAtom);
  const query = useQuery({
    ...rpcClient.viewers.list.queryOptions(),
    enabled: !skip && extension !== "",
    // A viewer an agent is writing shows its new version without a reload.
    refetchInterval: VIEWERS_POLL_MS,
  });
  const matching =
    skip || extension === ""
      ? []
      : (query.data ?? []).filter((viewer) =>
          viewer.extensions.includes(extension),
        );
  return {
    enabled: matching.find((viewer) => viewer.enabled),
    offered: matching.filter(
      (viewer) => !viewer.enabled && !notNow.has(viewer.id),
    ),
  };
}

/**
 * The extensions a turned-on viewer opens, each with that viewer's version,
 * for the listings that ask for a file's picture only where there is one.
 */
export function useViewerVersions(): Partial<Record<string, number>> {
  const { data } = useQuery({
    ...rpcClient.viewers.list.queryOptions(),
    refetchInterval: VIEWERS_POLL_MS,
    select: (viewers) =>
      Object.fromEntries(
        viewers
          .filter((viewer) => viewer.enabled)
          .toReversed()
          .flatMap((viewer) =>
            viewer.extensions.map((extension) => [extension, viewer.version]),
          ),
      ),
  });
  return data ?? {};
}

/** What a file is shown as, where the person picked from View as: a viewer's id, or the app's own view. */
const viewAsAtom = atom<Partial<Record<string, string>>>({});
/** Viewers the person said Not now to, this run. */
const notNowAtom = atom<ReadonlySet<string>>(new Set<string>());
export const BUILT_IN_VIEW = "built-in";

/** What `hostPath` is shown as, and a way to change it. */
export function useViewAs(hostPath: string) {
  const [chosen, setChosen] = useAtom(viewAsAtom);
  return [
    chosen[hostPath],
    (next: string) => {
      setChosen((current) => ({ ...current, [hostPath]: next }));
    },
  ] as const;
}

/**
 * Turns a viewer on or off, for what the person was shown it does: one that
 * edits is turned on to edit, as its offer says. Turning one on drops any
 * file of its types the person had put on the app's own view, so its files
 * show through it.
 */
export function useSetViewerEnabled() {
  const queryClient = useQueryClient();
  const setViewAs = useSetAtom(viewAsAtom);
  return async (
    { edits, extensions, id }: Pick<ViewerInfo, "edits" | "extensions" | "id">,
    enabled: boolean,
  ) => {
    await rpcClient.viewers.setEnabled.call({ edits, enabled, id });
    if (enabled) {
      setViewAs((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([hostPath, view]) =>
              view !== BUILT_IN_VIEW ||
              !extensions.includes(extensionOf(hostPath)),
          ),
        ),
      );
    }
    await queryClient.invalidateQueries({
      queryKey: rpcClient.viewers.list.key(),
    });
  };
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

const SAVE_ERROR_CODES = ["CHANGED", "FORBIDDEN", "NOT_ALLOWED", "REFUSED"];

/**
 * Saves the bytes a viewer sent over the file its frame was handed, then
 * says so in a toast whose Undo puts back what the save replaced.
 */
async function saveThroughViewer({
  base,
  bytes,
  file,
  viewer,
}: {
  base: string;
  bytes: Uint8Array<ArrayBuffer>;
  file: ViewerFile;
  viewer: ViewerInfo;
}): Promise<ViewerSaveResult> {
  const saved = await rpcClient.viewers.save.call({
    base,
    bytes: new Blob([bytes]),
    id: viewer.id,
    path: file.hostPath,
  });
  toast(`“${file.filename}” saved`, {
    action: {
      label: UNDO_LABEL,
      onClick: () => {
        rpcClient.viewers.restore
          .call({ base: saved.hash, copy: saved.kept, path: file.hostPath })
          .then(
            () => {
              toast("Undone");
            },
            (error: unknown) => {
              toast.error("Couldn’t undo the save", {
                cause: error,
                description: spokenMessage(error, SAVE_ERROR_CODES),
              });
            },
          );
      },
    },
  });
  return { hash: saved.hash, modified: saved.modified };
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
  fallback,
  file,
  onShowWithout,
  viewer,
}: {
  fallback: ReactNode;
  file: ViewerFile;
  /** Switches the file to the app's own view; left out where the app has none. */
  onShowWithout?: (() => void) | undefined;
  viewer: ViewerInfo;
}) {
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
  // Read by the port's handler, which outlives renders.
  const latest = useRef({ file, isReady, theme: resolvedTheme, viewer });
  useEffect(() => {
    latest.current = { file, isReady, theme: resolvedTheme, viewer };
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
            const { viewer: shown } = latest.current;
            answer(id, {
              hostCapabilities:
                shown.edits && shown.enabled ? { save: {} } : {},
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
          case "ui/save": {
            // What the frame sent, which may be anything.
            const { base, bytes } = (params ?? {}) as {
              base?: unknown;
              bytes?: unknown;
            };
            const { file: shownFile, viewer: shown } = latest.current;
            if (!shown.edits || !shown.enabled) {
              refuse(id, "This viewer can’t change files", "not-allowed");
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
            saveThroughViewer({
              base,
              bytes: new Uint8Array(
                bytes.buffer,
                bytes.byteOffset,
                bytes.length,
              ),
              file: shownFile,
              viewer: shown,
            }).then(
              (saved) => {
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

  // The theme follows the window's.
  useEffect(() => {
    port?.postMessage({
      jsonrpc: "2.0",
      method: "ui/notifications/host-context-changed",
      params: hostContext(resolvedTheme),
    });
  }, [port, resolvedTheme]);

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

  if (failure) {
    return (
      <ViewerFailed
        failure={failure}
        fallback={fallback}
        file={file}
        onShowWithout={onShowWithout}
        viewer={viewer}
      />
    );
  }
  return (
    <iframe
      className="size-full border-0"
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
  );
}

/** The area given back: the file as the app shows it, under what went wrong. */
function ViewerFailed({
  failure,
  fallback,
  file,
  onShowWithout,
  viewer,
}: {
  failure: Failure;
  fallback: ReactNode;
  file: ViewerFile;
  /** Switches the file to the app's own view; left out where the app has none. */
  onShowWithout?: (() => void) | undefined;
  viewer: ViewerInfo;
}) {
  const ask = useAskInNewChat();
  const why =
    failure.reason === "slow"
      ? `It didn’t finish drawing within ${String(VIEWER_READY_MS / 1000)} seconds.`
      : "It stopped with this error:";
  const words = [
    `The ${viewer.name} viewer in ${viewer.folder}/ couldn’t show ${file.hostPath}.`,
    failure.reason === "slow"
      ? `It didn’t call instrument.ready() within ${String(VIEWER_READY_MS / 1000)} seconds.`
      : `It threw:\n${failure.stack ?? failure.message ?? "(no message)"}`,
    "Fix the viewer so it shows this file. Keep it one self-contained index.html.",
  ].join("\n\n");
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 overflow-auto scroll-fade-y p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-muted/40 p-4">
        <p className="text-sm font-medium">
          The {viewer.name} viewer couldn’t show this file
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{why}</p>
        {failure.message && (
          <p className="mt-2 rounded-md bg-background p-2 font-mono text-xs break-words text-muted-foreground">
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
          {onShowWithout && (
            <Button onClick={onShowWithout} size="sm" variant="ghost">
              View without it
            </Button>
          )}
        </div>
      </div>
      {fallback}
    </div>
  );
}

/** Opens a draft with the words in it beside the tab, or `undefined` outside the app window. */
function useAskInNewChat() {
  const appWindow = useContext(WindowContext);
  const from = useGroupTab()?.id;
  if (!appWindow) {
    return;
  }
  return (words: string) => {
    appWindow.ask(words, { from });
  };
}

/**
 * The part of a file's empty state that turns a viewer on: what the viewer
 * shows, Turn on and Not now. Turning one on is the person's press on this
 * computer: an agent can write a viewer but never switch it on.
 */
export function ViewerOffer({ viewer }: { viewer: ViewerInfo }) {
  const setNotNow = useSetAtom(notNowAtom);
  const setEnabled = useSetViewerEnabled();
  return (
    // Centered with the file card's facts, and left-aligned once the card
    // sets them beside the picture.
    <div className="flex flex-col items-center gap-3 @[480px]/file-card:items-start">
      <div>
        <p className="text-sm">
          The {viewer.name} viewer can {viewer.edits ? "show and edit" : "show"}{" "}
          this file.
        </p>
        {viewer.description && (
          <p className="mt-1 text-xs text-muted-foreground">
            {viewer.description}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            void setEnabled(viewer, true);
          }}
          size="sm"
        >
          Turn on
        </Button>
        <Button
          className="text-muted-foreground"
          onClick={() => {
            setNotNow((current) => new Set(current).add(viewer.id));
          }}
          size="sm"
          variant="ghost"
        >
          Not now
        </Button>
      </div>
    </div>
  );
}
