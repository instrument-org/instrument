import { type StageCapability } from "@embedpdf/react/stage";
import { useEffect, useRef, useState } from "react";

const GLIDE_MS = 140;

/**
 * Zooms the pages in a short glide around the middle of the view. `level` is
 * where a glide under way will end, so a second press steps on from there
 * and not from wherever the first had got to.
 */
export function useZoomGlide(stage: StageCapability, currentLevel: number) {
  const [target, setTarget] = useState<null | number>(null);
  const frame = useRef(0);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  const glide = (land: () => void) => {
    cancelAnimationFrame(frame.current);
    const from = stage.getZoomLevel();
    // Landed on and taken back in one task, so no frame shows it.
    land();
    const to = stage.getZoomLevel();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || from === to) {
      setTarget(null);
      return;
    }
    stage.zoomTo(from);
    setTarget(to);
    const start = performance.now();
    const step = (now: number) => {
      const share = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
      if (share === 1) {
        land();
        setTarget(null);
        return;
      }
      const eased = 1 - (1 - share) ** 3;
      stage.zoomTo(from * (to / from) ** eased);
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  return {
    fit: () => {
      glide(() => {
        stage.fitWidth();
      });
    },
    level: target ?? currentLevel,
    to: (level: number) => {
      glide(() => {
        stage.zoomTo(level);
      });
    },
  };
}
