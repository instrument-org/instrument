import { cn } from "@/client/lib/utils";
import { SETUP_TEXT_SIZES } from "@/shared/zoom";
import * as SliderPrimitive from "@radix-ui/react-slider";

/** The slider's handle, whose middle stops half of this short of either end of the rail. */
const HANDLE_PX = 28;

/** Where along the slider the middle of the handle is at a stop. */
function stopLeft(index: number) {
  const along = index / (SETUP_TEXT_SIZES.length - 1);
  return `calc(${HANDLE_PX / 2}px + (100% - ${HANDLE_PX}px) * ${along})`;
}

/** The stop nearest `size`, for a zoom set elsewhere to one between or past the stops. */
function nearestStop(size: number) {
  return SETUP_TEXT_SIZES.reduce(
    (nearest, stop, index) =>
      Math.abs(stop - size) < Math.abs((SETUP_TEXT_SIZES[nearest] ?? 1) - size)
        ? index
        : nearest,
    0,
  );
}

/**
 * One message, as `UserMessage` draws it, and its answer, at `size`: what a
 * text size looks like. Meant to be drawn at 100% whatever the window's zoom
 * is (`zoom: calc(1 / var(--app-zoom))`), as the slider is.
 */
export function TextSizeExample({
  className,
  size,
}: {
  className?: string;
  size: number;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "flex h-45 w-140 flex-col justify-center overflow-hidden bg-card px-6",
        className,
      )}
    >
      <div
        className="transition-[zoom] duration-150 ease-out motion-reduce:transition-none"
        data-testid="text-size-example"
        style={{ zoom: size }}
      >
        <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-[oklch(from_var(--color-brand-500)_0.85_0.05_h)] px-3.5 py-2 text-[15px] leading-5.5 text-foreground dark:bg-[oklch(from_var(--color-brand-500)_0.36_0.06_h)]">
          Which place is closer to the lake?
        </p>
        <p className="mt-4 text-[15px] leading-[1.55] text-foreground">
          The cabin is a five-minute walk from the water.
        </p>
      </div>
    </div>
  );
}

/** The app's text sizes on a rail, with the default marked. */
export function TextSizeSlider({
  onChange,
  onSettle,
  size,
}: {
  onChange: (size: number) => void;
  /**
   * A drag let go, or a key pressed, at a new size. The slider measures
   * itself once a drag, so the page is zoomed here and never during one.
   */
  onSettle?: (size: number) => void;
  size: number;
}) {
  return (
    <div className="mt-6 flex items-start gap-4.5 font-medium text-muted-foreground">
      <span
        aria-hidden
        className="flex h-7 w-4 items-center justify-center text-[13px]"
      >
        A
      </span>
      <div className="relative h-12.5 w-107">
        {/* Before the slider, whose handle covers the dot it is on. */}
        {SETUP_TEXT_SIZES.map((stop, index) => (
          <span
            aria-hidden
            className="pointer-events-none absolute top-5.5 size-0.75 -translate-x-1/2 rounded-full bg-foreground/36"
            key={stop}
            style={{ left: stopLeft(index) }}
          />
        ))}
        {/* Its `before` takes presses on the dots and on Default as the slider's. */}
        <SliderPrimitive.Root
          className="relative flex h-7 touch-none items-center select-none before:absolute before:inset-x-0 before:top-0 before:h-12.5 [&>span:has([role=slider])]:transition-[left] [&>span:has([role=slider])]:duration-150 [&>span:has([role=slider])]:ease-out motion-reduce:[&>span:has([role=slider])]:transition-none"
          max={SETUP_TEXT_SIZES.length - 1}
          onValueChange={([index]) => {
            const next = SETUP_TEXT_SIZES[index ?? -1];
            if (next !== undefined) {
              onChange(next);
            }
          }}
          onValueCommit={([index]) => {
            const next = SETUP_TEXT_SIZES[index ?? -1];
            if (next !== undefined) {
              onSettle?.(next);
            }
          }}
          step={1}
          value={[nearestStop(size)]}
        >
          <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-foreground/12">
            <SliderPrimitive.Range className="absolute h-full bg-brand-600 transition-[right] duration-150 ease-out motion-reduce:transition-none" />
          </SliderPrimitive.Track>
          <SliderPrimitive.Thumb
            aria-label="Text size"
            aria-valuetext={`${Math.round(size * 100)}%`}
            className="block size-7 rounded-full bg-white shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1),0_1px_2px_rgb(0_0_0/0.1),0_2px_6px_rgb(0_0_0/0.1)] outline-none focus-visible:outline-[3px] focus-visible:outline-ring/50 focus-visible:[outline-style:solid]"
          />
        </SliderPrimitive.Root>
        <span
          className="pointer-events-none absolute top-8.25 -translate-x-1/2 text-[13px] leading-4.5"
          style={{ left: stopLeft(SETUP_TEXT_SIZES.indexOf(1)) }}
        >
          Default
        </span>
      </div>
      <span
        aria-hidden
        className="flex h-7 w-6 items-center justify-center text-[28px] leading-none"
      >
        A
      </span>
    </div>
  );
}
