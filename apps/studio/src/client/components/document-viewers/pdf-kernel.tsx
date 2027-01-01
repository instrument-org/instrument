import {
  createKernel,
  type Kernel,
  KernelProvider,
  viewerSettingsOf,
} from "@embedpdf/react/runtime";
import {
  browserClock,
  browserPrinter,
  browserTextMeasurer,
} from "@embedpdf/web";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { pdfEngine } from "./pdf-engine";
import { PDF_ACCENT } from "./pdf-accent";

const SETTINGS = viewerSettingsOf({
  accent: PDF_ACCENT,
  page: {
    shadow: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
  },
});

/**
 * The library's `<Viewer>`, with a say in when its documents close: that one
 * closes them as it unmounts, which loses what is still being typed, and
 * this one once `onLeaving` has settled. Its plugins are the ones it mounts
 * with.
 */
export function PdfKernel({
  children,
  fallback,
  onLeaving,
  plugins,
}: {
  children: ReactNode;
  fallback: ReactNode;
  onLeaving: () => Promise<unknown>;
  plugins: Parameters<typeof createKernel>[0]["plugins"];
}) {
  const [started, setStarted] = useState<
    { error: unknown } | { kernel: Kernel } | null
  >(null);
  const leave = useEffectEvent(onLeaving);

  useEffect(() => {
    let isGone = false;
    pdfEngine.warmup();
    const kernel = createKernel({
      clock: browserClock(),
      engine: pdfEngine,
      fetch: (url, init) => fetch(url, init),
      measurer: browserTextMeasurer(),
      plugins,
      printer: browserPrinter(),
      settings: SETTINGS,
    });
    kernel.start().then(
      () => {
        if (!isGone) {
          setStarted({ kernel });
        }
      },
      (error: unknown) => {
        if (!isGone) {
          setStarted({ error });
        }
      },
    );
    return () => {
      isGone = true;
      // The effect can run again in the same viewer, which then starts over.
      setStarted(null);
      void leave().finally(() => kernel.destroy());
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a kernel's plugins are settled when it is made
  }, []);

  if (started === null) {
    return fallback;
  }
  // Thrown so it reaches the surface's `CatchBoundary`, which owns the
  // "preview unavailable" card for every viewer.
  if ("error" in started) {
    throw started.error;
  }
  return <KernelProvider kernel={started.kernel}>{children}</KernelProvider>;
}
