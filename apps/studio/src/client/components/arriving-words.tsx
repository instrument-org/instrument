import { useState } from "react";

/** A stretch of a line's text, with the class its words take. */
type Stretch = { className?: string; text: string };

/** The whole text as one stretch with no class of its own. */
function wholeText(text: string): readonly Stretch[] {
  return [{ text }];
}

/**
 * A line of words that fade in as a reply's do (`stream-word-in`): words added
 * to the end fade in alone, and different words fade in whole. The words there
 * when it is first drawn don't fade, so a line that arrives by some other
 * motion (a roll, a fold) keeps only that one. A word already shown keeps its
 * element, so it never fades again.
 *
 * `stretches` cuts the text into runs that take a class of their own, each
 * word ending where its stretch does.
 */
export function ArrivingWords({
  stretches = wholeText,
  text,
}: {
  stretches?: (text: string) => readonly Stretch[];
  text: string;
}) {
  const words = stretches(text).flatMap(({ className, text: run }) =>
    run.split(/(?<=\s)/).map((word) => ({ className, word })),
  );
  const [shownText, setShownText] = useState(text);
  const [line, setLine] = useState({ firstDrawn: words.length, key: 0 });
  if (text !== shownText) {
    setShownText(text);
    if (!text.startsWith(shownText)) {
      setLine({ firstDrawn: 0, key: line.key + 1 });
    }
  }
  return (
    <span key={line.key}>
      {words.map(({ className, word }, index) => (
        <span
          className={className}
          data-stream-word={index < line.firstDrawn ? undefined : ""}
          // Its place in the line, so a word that grows keeps its element.
          key={index}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
