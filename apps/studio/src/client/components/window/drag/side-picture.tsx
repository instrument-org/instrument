import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { type LiftedSide, liftedSideAtom, ridesAsPicture } from "./held-side";
import { currentDrag, dragAtom, dragPoint, useDragFrame } from "./session";

/** The box a side's picture is fitted in at the pointer. */
const PICTURE_PX = { height: 240, width: 300 };
/** How long it takes to shrink to the pointer, and to grow into its place. */
const SHRINK_MS = 160;
const GROW_MS = 180;
/** How long it stays over the side back in its place, for the side's page to draw there. */
const COVER_MS = 60;

const isStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A split's side held by its gripper, as a small picture of itself: it
 * shrinks out of its place to the pointer, which keeps the spot in it that
 * was pressed, and let go it grows into the place left for it
 * (`data-side-slot`).
 */
export function SidePicture() {
  const lifted = useAtomValue(liftedSideAtom);
  return lifted?.picture && lifted.phase !== "taking" ? (
    <Picture lifted={lifted} picture={lifted.picture} />
  ) : null;
}

function Picture({ lifted, picture }: { lifted: LiftedSide; picture: string }) {
  const landing = useAtomValue(dragAtom)?.landing;
  const setLifted = useSetAtom(liftedSideAtom);
  const ref = useRef<HTMLDivElement>(null);
  const liftedAt = useRef<number>(undefined);
  const { card, phase, pressedAt } = lifted;
  const stand = () => {
    const element = ref.current;
    if (!element || phase !== "lifted") {
      return;
    }
    const now = performance.now();
    const since = liftedAt.current ?? now;
    liftedAt.current = since;
    const done = isStill() ? 1 : Math.min((now - since) / SHRINK_MS, 1);
    const small = Math.min(
      PICTURE_PX.width / card.width,
      PICTURE_PX.height / card.height,
      1,
    );
    const scale = 1 + (small - 1) * (1 - (1 - done) ** 3);
    element.style.width = `${card.width * scale}px`;
    element.style.height = `${card.height * scale}px`;
    element.style.left = `${dragPoint.x - pressedAt.x * scale}px`;
    element.style.top = `${dragPoint.y - pressedAt.y * scale}px`;
  };
  useLayoutEffect(stand);
  useDragFrame(stand);

  // Past the window's edge main shows it, from the first time it goes there.
  const outside = useRef<{ isOut: boolean; x: number; y: number }>(undefined);
  useDragFrame(() => {
    const isOut = currentDrag()?.landing?.kind === "window";
    const was = outside.current;
    const point = { x: dragPoint.x, y: dragPoint.y };
    if (!isOut && !was?.isOut) {
      return;
    }
    outside.current = { isOut, ...point };
    if (!was) {
      const { height, left, top, width } = card;
      void safe(
        rpcClient.window.startSidePicture.call({
          card: { height, width, x: left, y: top },
          hold: { x: pressedAt.x / width, y: pressedAt.y / height },
          image: picture,
          point,
        }),
      ).then(({ data }) => {
        setLifted((now) =>
          now?.held === lifted.held
            ? { ...now, isCarriedOutside: data === true }
            : now,
        );
      });
    } else if (was.isOut !== isOut || was.x !== point.x || was.y !== point.y) {
      void safe(rpcClient.window.noteSidePicture.call(isOut ? { point } : {}));
    }
  });
  // Let go there, the window opening for it has taken the picture by now.
  useEffect(
    () => () => {
      if (outside.current) {
        void safe(rpcClient.window.endSidePicture.call());
      }
    },
    [],
  );

  const change = useEffectEvent((next: LiftedSide["phase"] | undefined) => {
    setLifted((now) =>
      now?.held === lifted.held ? next && { ...now, phase: next } : now,
    );
  });
  // Measured in the commit that lets it go, which lays the slot out where
  // the side is to stand.
  useLayoutEffect(() => {
    const element = ref.current;
    if (phase !== "returning" || !element) {
      return;
    }
    const slot = document
      .querySelector("[data-group-up] [data-side-slot]")
      ?.getBoundingClientRect();
    if (!slot || isStill()) {
      change("returned");
      return;
    }
    const { height, left, top, width } = element.style;
    const animation = element.animate(
      [
        { height, left, top, width },
        {
          height: `${slot.height}px`,
          left: `${slot.left}px`,
          top: `${slot.top}px`,
          width: `${slot.width}px`,
        },
      ],
      {
        duration: GROW_MS,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        fill: "forwards",
      },
    );
    const onFinish = () => {
      change("returned");
    };
    animation.addEventListener("finish", onFinish);
    return () => {
      animation.removeEventListener("finish", onFinish);
    };
  }, [phase]);
  useEffect(() => {
    if (phase !== "returned") {
      return;
    }
    const timer = setTimeout(() => {
      change(undefined);
    }, COVER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [phase]);

  return (
    <div
      aria-hidden
      // oxlint-disable-next-line studio/float-outside-tab -- drawn once per window in the window's frame (`WindowShell`), never inside a tab
      className="pointer-events-none fixed inset-0 z-(--layer-drag) overflow-hidden"
    >
      <div
        className={cn(
          "absolute overflow-hidden rounded-pane bg-card shadow-[0_8px_24px_rgb(0_0_0/0.18),0_0_0_1px_rgb(0_0_0/0.06)] transition-opacity duration-120 dark:shadow-[0_8px_24px_rgb(0_0_0/0.5),0_0_0_1px_rgb(255_255_255/0.08)]",
          phase === "lifted" && !ridesAsPicture(lifted, landing) && "opacity-0",
        )}
        data-held-side=""
        ref={ref}
      >
        <img
          alt=""
          className="size-full object-cover object-top"
          draggable={false}
          src={picture}
        />
      </div>
    </div>
  );
}
