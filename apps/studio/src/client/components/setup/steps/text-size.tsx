import { zoomAtom, zoomPickedInSetupAtom } from "@/client/atoms/zoom";
import { SETUP_TEXT_SIZES } from "@/shared/zoom";
import { APP_NAME } from "@instrument-org/shared";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { useAtom, useSetAtom } from "jotai";
import { useState } from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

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
 * How large everything in the app is, which is the app's own zoom. Only the
 * example follows the slider, so the slider stays under the pointer; the
 * window takes the size on Continue. The example and the slider are drawn at
 * 100% whatever the window's zoom is, so the example is at its true size.
 */
export function TextSizeStep({ onBack, onContinue }: SetupStepProps) {
  const [zoom, setZoom] = useAtom(zoomAtom);
  const setPickedInSetup = useSetAtom(zoomPickedInSetupAtom);
  const [picked, setPicked] = useState<{ over: number; size: number }>();
  // A zoom chord pressed after a pick is the later choice.
  const size = picked?.over === zoom ? picked.size : zoom;

  return (
    <SetupPage
      align="center"
      footer={
        <SetupFooter
          onBack={onBack}
          onContinue={() => {
            if (size !== zoom) {
              setPickedInSetup(size);
              setZoom(size);
            }
            onContinue();
          }}
        />
      }
      // copy: neil
      subtitle={
        <>
          Choose your preferred text reading size in {APP_NAME}.
          <br />
          You can change this any time in Settings.
        </>
      }
      // copy: neil
      title="Choose your text size"
    >
      <div className="[zoom:calc(1/var(--app-zoom,1))]">
        <div className="mt-8 flex flex-col items-center rounded-[32px] border-2 border-white/30 bg-white/30 p-6 dark:border-white/5 dark:bg-setup-tile">
          <Example size={size} />
          <SizeSlider
            onChange={(next) => {
              setPicked({ over: zoom, size: next });
            }}
            size={size}
          />
        </div>
      </div>
    </SetupPage>
  );
}

/** One message, as `UserMessage` draws it, and its answer, at `size`. */
function Example({ size }: { size: number }) {
  return (
    <div
      aria-hidden
      className="rounded-2xl bg-white p-1.25 shadow-xs dark:bg-setup-tile"
    >
      <div className="flex h-45 w-140 flex-col justify-center overflow-hidden rounded-[11px] bg-card px-6">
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
    </div>
  );
}

function SizeSlider({
  onChange,
  size,
}: {
  onChange: (size: number) => void;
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
