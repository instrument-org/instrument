import { type TextEdit } from "@instrument-org/workspace/client";
import { useState } from "react";

import { plainTextOf } from "./reply-blocks/plain-text";

/** How many edits show before the rest wait behind Show more. */
const SHOWN_EDITS = 3;

/**
 * What changed in a text, a paragraph per sentence: the old words crossed out
 * before the new ones, or alone for a sentence taken out. `more` is how many
 * edits there were past the ones given.
 */
export function TextEdits({
  edits,
  more = 0,
}: {
  edits: readonly TextEdit[];
  more?: number | undefined;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const shown = isOpen ? edits : edits.slice(0, SHOWN_EDITS);
  const waiting = edits.length - shown.length;
  return (
    <div className="mt-1 flex flex-col gap-1 text-xs leading-4">
      {shown.map(({ after, before }, index) => (
        // Edits never move or change once shown, so their places name them.
        <p className="text-pretty wrap-break-word" dir="auto" key={index}>
          {before !== undefined && (
            <del className="text-faint-foreground">{plainTextOf(before)}</del>
          )}
          {before !== undefined && after !== undefined && " "}
          {after !== undefined && (
            <ins className="text-foreground no-underline">
              {plainTextOf(after)}
            </ins>
          )}
        </p>
      ))}
      {waiting > 0 ? (
        <button
          className="text-left text-muted-foreground hover:text-foreground"
          onClick={() => {
            setIsOpen(true);
          }}
          type="button"
        >
          Show {(waiting + more).toString()} more
        </button>
      ) : (
        more > 0 && (
          <span className="text-faint-foreground">
            And {more.toString()} more {more === 1 ? "change" : "changes"}
          </span>
        )
      )}
    </div>
  );
}
