import { featuresAtom } from "@/client/atoms/features";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useTheme } from "@/client/components/theme-provider";
import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { rpcClient } from "@/client/rpc/client";
import { currentOs } from "@/client/lib/utils";
import { extensionOf } from "@/shared/rendered-kinds";
import {
  checkBarControls,
  type ViewerBarControl,
  ViewerBarControlsSchema,
  type ViewerBarKey,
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
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";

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

const VIEWERS_POLL_MS = 3000;

/**
 * What each file type is shown with, where the person picked from View
 * With: a viewer's id, or {@link BUILT_IN_VIEW}. A type with no pick shows
 * in its first viewer that is on.
 */
const viewWithAtom = atomWithStorage<Partial<Record<string, string>>>(
  "studio.viewer-choices.v1",
  {},
);
export const BUILT_IN_VIEW = "built-in";

/** Where a viewer's page is. */
export function viewerPageHref(id: string) {
  return `/viewers/${encodeURIComponent(id)}`;
}

/**
 * The viewers that are on for a file's type, the one it is shown with
 * (`shown`, none where the person picked the app's own view), and a way to
 * pick, which every file of the type follows.
 */
export function useViewersFor(
  filename: string,
  { skip = false }: { skip?: boolean } = {},
) {
  const extension = extensionOf(filename);
  const [choices, setChoices] = useAtom(viewWithAtom);
  const query = useQuery({
    ...rpcClient.viewers.list.queryOptions(),
    enabled: !skip && extension !== "",
    // A viewer an agent is writing shows its new version without a reload,
    // and one just made shows the files of its type.
    refetchInterval: VIEWERS_POLL_MS,
  });
  const on =
    skip || extension === ""
      ? []
      : (query.data ?? []).filter(
          (viewer) => viewer.enabled && viewer.extensions.includes(extension),
        );
  const choice = choices[extension];
  return {
    choose: (next: string) => {
      setChoices((current) => ({ ...current, [extension]: next }));
    },
    on,
    shown:
      choice === BUILT_IN_VIEW
        ? undefined
        : (on.find((viewer) => viewer.id === choice) ?? on[0]),
  };
}

/**
 * The extensions an on viewer opens, each with that viewer's version,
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

/** Turns a viewer on or off. */
export function useSetViewerEnabled() {
  const queryClient = useQueryClient();
  return async ({ id }: Pick<ViewerInfo, "id">, enabled: boolean) => {
    await rpcClient.viewers.setEnabled.call({ enabled, id });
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

/** The longest text or quote a viewer's ask types into the box. */
const ASK_MAX_CHARS = 4000;

/**
 * What a viewer's `ui/ask` types into the chat box beside: its quote as a
 * Markdown quotation, then its text. `undefined` for one that doesn't read.
 */
export function askWords(params: unknown): string | undefined {
  // What the frame sent, which may be anything.
  const { quote, text } = (params ?? {}) as { quote?: unknown; text?: unknown };
  if (
    typeof text !== "string" ||
    text.length > ASK_MAX_CHARS ||
    (quote !== undefined &&
      (typeof quote !== "string" || quote.length > ASK_MAX_CHARS))
  ) {
    return undefined;
  }
  if (quote === undefined || quote.trim() === "") {
    return text;
  }
  const quoted = quote
    .trim()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `${quoted}\n\n${text}`;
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
 * is set on the frame's first save, which keeps what it replaces.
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
  fallback,
  file,
  hasOwnView,
  onShowWithout,
  viewer,
}: {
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
  const [bar, setBar] = useState<{
    controls: ViewerBarControl[];
    keys: ViewerBarKey[];
  }>({ controls: [], keys: [] });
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
  // Whether this opening has saved yet: only its first save keeps a copy.
  const hasSaved = useRef(false);
  // Read by the port's handler, which outlives renders.
  const latest = useRef({ ask, file, isReady, theme: resolvedTheme, viewer });
  useEffect(() => {
    latest.current = { ask, file, isReady, theme: resolvedTheme, viewer };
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
          case "ui/ask": {
            const words = askWords(params);
            const { ask: askBeside } = latest.current;
            if (words === undefined || !askBeside) {
              refuse(id, "ui/ask takes { text, quote? } in a file tab");
              return;
            }
            askBeside(words);
            answer(id, {});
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
            const { controls, keys, refused } = checkBarControls(
              parsed.data,
              currentOs(),
            );
            setBar({ controls, keys });
            answer(id, { keys, refused });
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
            const keep = !hasSaved.current;
            hasSaved.current = true;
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

  const head = (
    <ViewerBar
      controls={failure ? [] : bar.controls}
      hasOwnView={hasOwnView}
      keys={bar.keys}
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
          ask(`Improve the ${viewer.name} viewer in ${viewer.folder}/: `);
        })
      }
      onPress={(press) => {
        port?.postMessage({
          jsonrpc: "2.0",
          method: "ui/notifications/bar",
          params: press,
        });
      }}
      onShowWithout={onShowWithout}
      viewer={viewer}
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
          onShowWithout={hasOwnView ? onShowWithout : undefined}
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
    "Fix the viewer so it shows this file.",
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
export function useAskInNewChat() {
  const appWindow = useContext(WindowContext);
  const from = useGroupTab()?.id;
  if (!appWindow) {
    return;
  }
  return (words: string) => {
    appWindow.ask(words, { from });
  };
}

/** What a chat is asked when the person asks for a viewer of `filename`'s type. */
export function makeViewerRequest(filename: string) {
  return `Make a viewer for .${extensionOf(filename)} files like ${filename}.`;
}

/**
 * Under the card of a file nothing in the app can show, where the Developer
 * flag Viewers is on: a way to have a viewer made for its type, which opens
 * a chat beside the file with the request typed in its box.
 */
export function MakeViewerOffer({ filename }: { filename: string }) {
  const isOn = useAtomValue(featuresAtom).viewers;
  const ask = useAskInNewChat();
  // Where one is there and the person picked No Viewer, View With has it.
  const hasViewer = useViewersFor(filename).on.length > 0;
  if (!isOn || !ask || hasViewer || extensionOf(filename) === "") {
    return null;
  }
  return (
    <div className="flex max-w-xl flex-col items-center gap-3 px-8 pb-8 text-center">
      <p className="text-sm text-muted-foreground">
        Instrument can make a viewer so {filename} opens right here.
      </p>
      <Button
        onClick={() => {
          ask(makeViewerRequest(filename));
        }}
        size="sm"
        variant="outline"
      >
        <InstrumentGlyph
          className="text-brand-600 dark:text-brand-400"
          size={14}
        />
        Make a viewer
      </Button>
    </div>
  );
}
