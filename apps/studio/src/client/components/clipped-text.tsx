import { easeHeight } from "@/client/lib/ease-height";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { useLayoutEffect, useRef, useState } from "react";

import { useKeptOpen } from "./transcript/kept-open";
import { useReleaseAutoScroll } from "./transcript-scroll-context";

/** How many lines past the cut a text may run and still show whole: Show more takes a line itself. */
const SPARE_LINES = 2;

/**
 * Words a person typed or dictated, where any length of them can turn up in a
 * chat: cut to `lines` with a fade and Show more, which opens them in place
 * over Show less. A text a line or two longer shows whole. Opened, it scrolls
 * only past about eighty lines, as a sent message does.
 */
export function ClippedText({
  isCentered = false,
  keptAs,
  linePx,
  lines,
  text,
}: {
  /** Whether Show more stands in the middle, as under a message, rather than where the words start. */
  isCentered?: boolean;
  /** What the transcript keeps it open under (`useKeptOpen`). */
  keptAs: string;
  /** The height of a line of the text around it. */
  linePx: number;
  lines: number;
  text: string;
}) {
  const releaseAutoScroll = useReleaseAutoScroll();
  const [isOpen = false, setIsOpen] = useKeptOpen(keptAs);
  const [isLong, setIsLong] = useState(false);
  const textRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element) {
      return;
    }
    // `scrollHeight` is the whole text's height, cut or not.
    const measure = () => {
      setIsLong(element.scrollHeight > (lines + SPARE_LINES) * linePx + 1);
    };
    // Before it is first painted, so a long text never shows whole for a frame.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [linePx, lines, text]);

  const isCut = isLong && !isOpen;
  return (
    <span className="block min-w-0">
      <span
        className={cn(
          "block break-words whitespace-pre-wrap",
          isCut && "overflow-hidden mask-b-from-[calc(100%-2.5rem)]",
          isLong && isOpen && "max-h-400 overflow-y-auto scroll-fade-y",
        )}
        data-slot="clipped-text"
        ref={textRef}
        style={isCut ? { maxHeight: lines * linePx } : undefined}
      >
        {text}
      </span>
      {isLong && (
        <button
          aria-expanded={isOpen}
          className={cn(
            "flex items-center gap-1 pt-1 text-xs text-muted-foreground hover:text-foreground",
            isCentered && "w-full justify-center",
          )}
          onClick={() => {
            easeHeight(textRef.current, {
              change: () => {
                releaseAutoScroll();
                setIsOpen(!isOpen);
              },
              opens: !isOpen,
            });
          }}
          type="button"
        >
          {isOpen ? "Show less" : "Show more"}
          <CaretDownIcon
            className={cn(
              "size-3 transition-[rotate] duration-200 ease-out motion-reduce:transition-none",
              isOpen && "-rotate-180",
            )}
          />
        </button>
      )}
    </span>
  );
}
