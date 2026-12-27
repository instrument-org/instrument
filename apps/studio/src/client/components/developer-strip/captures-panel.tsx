import {
  openCaptureEditor,
  trashCapture,
  useCaptures,
} from "@/client/components/captures/capture-store";
import { CapturesGrid } from "@/client/components/captures/captures-grid";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { toast } from "@/client/lib/toast";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SHORTCUTS } from "@/shared/shortcuts";

import { StripHeading } from "./strip-popover";

/** Every capture on this computer, each opening in its editor. */
export function CapturesPanel({ onClose }: { onClose: () => void }) {
  const captures = useCaptures();
  const { showInFileManager } = osConventions();
  const shortcut = formatAcceleratorText(SHORTCUTS.captureWindow.accelerator);
  return (
    <>
      <StripHeading
        end={
          <button
            className="hover:text-foreground"
            onClick={() => {
              void rpcClient.captures.show.call({}).catch((error: unknown) => {
                toast.error("Couldn’t show the captures", {
                  cause: error,
                });
              });
            }}
            type="button"
          >
            {showInFileManager}
          </button>
        }
      >
        captures
      </StripHeading>
      <div className="h-[20.5rem] overflow-y-auto scroll-fade-y p-3 font-sans">
        {captures.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Press {shortcut} to capture the window.
          </p>
        ) : (
          <CapturesGrid
            captures={captures}
            onPick={(capture) => {
              onClose();
              openCaptureEditor(capture);
            }}
            onTrash={(capture) => {
              void trashCapture(capture);
            }}
          />
        )}
      </div>
    </>
  );
}
