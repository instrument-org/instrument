import { cn } from "@/client/lib/utils";
import * as React from "react";

// Somewhere a keypress belongs to whoever is typing there.
export function isEditableTarget(target: HTMLElement) {
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}
/**
 * A name typed over where it sits, the way the Finder edits one: the field
 * opens with the base name selected so typing keeps the extension, Return
 * accepts it, Escape abandons it, and the field losing the keyboard accepts
 * it. What an accept means (an unchanged name is none) is the rename
 * machine's; the field only reports. Every press stays in the field, so the
 * letters and arrows a name is typed with are never read as walking the
 * folder.
 */
export function FileSystemNameField({
  className,
  draft,
  inputRef,
  onAccept,
  onCancel,
  readOnly,
}: {
  className?: string;
  /** What the field opens holding. */
  draft: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onAccept: (text: string) => void;
  onCancel: () => void;
  /** While the name is being written, so it can be neither changed nor accepted twice. */
  readOnly: boolean;
}) {
  React.useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const dot = input.value.lastIndexOf(".");
    input.focus();
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
  }, [inputRef]);
  return (
    <input
      aria-label="Name"
      // Typed over where the name stood, the way the Finder does it: the
      // row's own font, an opaque box of the Finder's ground over the
      // selection, as wide as the name, and an outline that takes no room,
      // the box bleeding a hair past the name (each caller's margin gives
      // the hair back) so not a letter moves.
      className={cn(
        "field-sizing-content max-w-full min-w-4 shrink rounded-[3px] bg-background px-0.5 py-0 text-foreground ring-1 ring-ring outline-none [font:inherit]",
        className,
      )}
      defaultValue={draft}
      onBlur={(event) => {
        // The window going to another app takes the keyboard from the field
        // and gives it back on return, as the Finder's does; only the
        // keyboard going elsewhere in the window ends the naming.
        if (!document.hasFocus()) return;
        onAccept(event.currentTarget.value);
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          onAccept(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      readOnly={readOnly}
      ref={inputRef}
      type="text"
    />
  );
}
