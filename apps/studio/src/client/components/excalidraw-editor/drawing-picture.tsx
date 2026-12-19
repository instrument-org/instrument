import { useTheme } from "@/client/components/theme-provider";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { useEffect, useRef, useState } from "react";

import { loadExcalidraw } from "./load-excalidraw";
import { type SceneElement, sizedText } from "./scene-sync";

type ExportToSvg = (options: {
  appState: { exportBackground: boolean; exportWithDarkMode: boolean };
  elements: readonly unknown[];
  exportPadding: number;
  files: null | Record<string, unknown>;
}) => Promise<SVGSVGElement>;

/**
 * An `.excalidraw` file drawn as a picture: the drawing exported to SVG, as
 * Excalidraw itself would draw it, in the app's theme. Read only; opening the
 * file is what edits it.
 *
 * Drawn from the file's URL, as an image tile is. The file channel serves the
 * file as it is now (the URL's version only keys the cache), so every reply
 * naming a drawing shows its latest state.
 *
 * Each export is kept in the main process by a digest of the drawing's JSON
 * and the theme (`drawing-pictures.ts`), so a drawing drawn before, in this
 * launch or an earlier one, shows without loading Excalidraw.
 */
export function DrawingPicture({
  className,
  fallback,
  url,
}: {
  className?: string;
  /** Shown while it draws, and in its place when the file is not a drawing. */
  fallback: React.ReactNode;
  url: string;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const box = useRef<HTMLDivElement>(null);
  // How the latest draw ended, and what it drew; loading until the one for
  // this file and theme ends.
  const [settled, setSettled] = useState<{
    isDark: boolean;
    state: "drawn" | "failed";
    url: string;
  }>();
  const state =
    settled?.url === url && settled.isDark === isDark
      ? settled.state
      : "loading";

  useEffect(() => {
    let canceled = false;
    const draw = async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const text = await response.text();
      const theme = isDark ? "dark" : "light";
      const digest = await sha256Hex(text);
      const kept = await rpcClient.files.drawingPicture
        .call({ digest, theme })
        .catch(() => {
          // None kept to read: export it, as for a drawing never drawn.
          return null;
        });
      const svg =
        kept === null ? await exported(text, isDark) : parsedSvg(kept);
      if (!svg) {
        throw new Error("Not a drawing’s picture");
      }
      if (kept === null) {
        void rpcClient.files.keepDrawingPicture
          .call({
            digest,
            svg: new XMLSerializer().serializeToString(svg),
            theme,
          })
          .catch(() => {
            // The picture is already drawn; not keeping it costs only an
            // export the next time.
          });
      }
      if (canceled || !box.current) {
        return;
      }
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.classList.add("size-full");
      box.current.replaceChildren(svg);
      setSettled({ isDark, state: "drawn", url });
    };
    draw().catch(() => {
      if (!canceled) {
        setSettled({ isDark, state: "failed", url });
      }
    });
    return () => {
      canceled = true;
    };
  }, [url, isDark]);

  return (
    <div className={cn("relative size-full", className)}>
      <div
        aria-hidden={state !== "drawn"}
        className={cn("size-full p-2", state !== "drawn" && "invisible")}
        ref={box}
      />
      {state !== "drawn" && <div className="absolute inset-0">{fallback}</div>}
    </div>
  );
}

/** The drawing in `text` exported to SVG, as Excalidraw itself would draw it. */
async function exported(text: string, isDark: boolean) {
  // As written on disk; Excalidraw restores whatever it leaves out.
  const scene = JSON.parse(text) as {
    elements?: SceneElement[];
    files?: Record<string, unknown>;
  };
  const excalidraw = await loadExcalidraw();
  const { restoreElements } = excalidraw;
  // `as`: the package declares exportToSvg through a types path the
  // linter's checker cannot resolve, though tsc can; this is the part of
  // its signature used here.
  const exportToSvg = excalidraw.exportToSvg as unknown as ExportToSvg;
  const elements = restoreElements(
    (scene.elements ?? []).map(sizedText) as unknown as Parameters<
      typeof restoreElements
    >[0],
    null,
    { refreshDimensions: true },
  );
  return exportToSvg({
    appState: { exportBackground: false, exportWithDarkMode: isDark },
    elements,
    exportPadding: 16,
    files: scene.files ?? null,
  });
}

/** A kept picture read back, or null where it is not an SVG. */
function parsedSvg(kept: string) {
  const root = new DOMParser().parseFromString(
    kept,
    "image/svg+xml",
  ).documentElement;
  return root instanceof SVGSVGElement ? root : null;
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
