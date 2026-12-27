import { zoomAtom, zoomPickedAsTextSizeAtom } from "@/client/atoms/zoom";
import {
  TextSizeExample,
  TextSizeSlider,
} from "@/client/components/text-size-picker";
import { APP_NAME } from "@instrument-org/shared";
import { useAtom, useSetAtom } from "jotai";
import { useState } from "react";

import { SetupFooter, SetupPage } from "../kit/setup-page";
import { type SetupStepProps } from "../step-props";

/**
 * How large everything in the app is, which is the app's own zoom. Only the
 * example follows the slider, so the slider stays under the pointer; the
 * window takes the size on Continue. The example and the slider are drawn at
 * 100% whatever the window's zoom is, so the example is at its true size.
 */
export function TextSizeStep({ onBack, onContinue }: SetupStepProps) {
  const [zoom, setZoom] = useAtom(zoomAtom);
  const setPickedAsTextSize = useSetAtom(zoomPickedAsTextSizeAtom);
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
              setPickedAsTextSize(size);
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
          <div className="rounded-2xl bg-white p-1.25 shadow-xs dark:bg-setup-tile">
            <TextSizeExample className="rounded-[11px]" size={size} />
          </div>
          <TextSizeSlider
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
