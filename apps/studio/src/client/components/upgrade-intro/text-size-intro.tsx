import { zoomAtom, zoomPickedAsTextSizeAtom } from "@/client/atoms/zoom";
import {
  TextSizeExample,
  TextSizeSlider,
} from "@/client/components/text-size-picker";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  DEFAULT_ANSWER,
  pressDefaultOnReturn,
} from "@/client/components/ui/press-default";
import { inPage } from "@/client/lib/page-zoom";
import { APP_NAME } from "@instrument-org/shared";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtom, useSetAtom } from "jotai";
import { useState } from "react";

/**
 * Setup's text size, for someone whose setup finished before it asked. The
 * app behind the dialog takes each size as it is picked, and Done keeps it;
 * closing the dialog any other way goes back to the size it opened at. The
 * dialog is drawn at 100% whatever the window's zoom is, so it stays the
 * same size and in the same place as the app changes behind it.
 */
export function TextSizeIntro({
  onClose,
  onExited,
}: {
  /** The person answered it, or put it away. */
  onClose: () => void;
  onExited: () => void;
}) {
  const [zoom, setZoom] = useAtom(zoomAtom);
  const setPickedAsTextSize = useSetAtom(zoomPickedAsTextSizeAtom);
  const [isOpen, setOpen] = useState(true);
  const [openedAt, setOpenedAt] = useState(zoom);
  /** Where the handle is while a drag has yet to be let go. */
  const [dragged, setDragged] = useState<number>();
  /** The size this last gave the app, to tell a zoom chord's from it. */
  const [applied, setApplied] = useState(zoom);
  if (zoom !== applied) {
    // A zoom chord is a choice of its own, which closing doesn't undo.
    setApplied(zoom);
    setOpenedAt(zoom);
    setDragged(undefined);
  }

  const apply = (size: number) => {
    setDragged(undefined);
    if (size !== zoom) {
      setApplied(size);
      setPickedAsTextSize(size);
      setZoom(size);
    }
  };
  const close = () => {
    setOpen(false);
    onClose();
  };
  const size = dragged ?? zoom;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          apply(openedAt);
          close();
        }
      }}
      open={isOpen}
    >
      <DialogContent
        className="gap-0 rounded-[calc(24px/var(--app-zoom,1))] bg-background p-0 outline-none"
        closesForLink
        maxWidth={inPage(660)}
        onExitComplete={onExited}
        onKeyDown={pressDefaultOnReturn}
        // The keyboard starts on the dialog itself, with nothing ringed.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
        showCloseButton={false}
      >
        <div className="relative flex [zoom:calc(1/var(--app-zoom,1))] flex-col items-center px-10 pt-11 pb-7">
          <DialogTitle className="text-center font-serif text-3xl/[38px] font-normal">
            {/* copy: neil */}
            Choose your text size
          </DialogTitle>
          <DialogDescription className="mt-3 text-center text-base text-muted-foreground">
            {/* copy: neil */}
            Choose your preferred text reading size in {APP_NAME}.
            <br />
            You can change this any time in Settings.
          </DialogDescription>
          <TextSizeExample
            className="mt-7 rounded-2xl border border-border"
            size={size}
          />
          <TextSizeSlider onChange={setDragged} onSettle={apply} size={size} />
          <div className="mt-7 flex w-full justify-end">
            <Button
              {...DEFAULT_ANSWER}
              onClick={close}
              size="lg"
              variant="brand"
            >
              Done
            </Button>
          </div>
          <DialogClose asChild>
            <Button
              aria-label="Close"
              className="absolute top-4 right-4"
              size="icon"
              variant="ghost"
            >
              <XIcon className="size-4" />
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
