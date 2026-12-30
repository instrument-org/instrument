import {
  contrastGrade,
  contrastRatio,
  ratioText,
  type Rgba,
} from "@/client/lib/css-color";
import { readColor } from "@/client/lib/read-color";
import { WarningIcon } from "@phosphor-icons/react/Warning";

import { ColorPopover, ColorSwatch } from "./color-swatch";
import { completeLines } from "./parse-body";
import { type PaletteEntry, parsePalette } from "./parse-palette";
import { useReplyMarkdown } from "./reply-markdown-context";

// The one style for every word around a color, as in a numbers block.
const AROUND = "text-[0.8125em] leading-snug text-muted-foreground";

type Read = PaletteEntry & { rgba: Rgba };
type Pair = Read & { background: string; backgroundRgba: Rgba };

function Tile({ entry }: { entry: Read }) {
  const markdown = useReplyMarkdown();
  return (
    <div className="flex min-w-0 flex-col">
      <ColorPopover
        className="block w-full rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
        color={entry.rgba}
        css={entry.color}
      >
        <ColorSwatch
          className="block h-[3.5em] w-full rounded-lg"
          css={entry.color}
        />
      </ColorPopover>
      <div className="mt-[0.5em] truncate text-[0.875em] leading-snug font-medium">
        {markdown.inline(entry.label)}
      </div>
      <div className={`${AROUND} truncate font-mono`}>{entry.color}</div>
      {entry.note && (
        <div className={AROUND}>{markdown.inline(entry.note)}</div>
      )}
    </div>
  );
}

function PairRow({ pair }: { pair: Pair }) {
  const markdown = useReplyMarkdown();
  const ratio = contrastRatio(pair.rgba, pair.backgroundRgba);
  const grade = contrastGrade(ratio);
  return (
    <div className="flex items-center gap-[0.75em] border-t border-foreground/6 py-[0.5em] first:border-t-0 first:pt-0 last:pb-0">
      <span
        aria-hidden
        className="flex h-[2.5em] w-[3.5em] shrink-0 items-center justify-center rounded-lg font-medium ring-1 ring-foreground/15 ring-inset"
        style={{ background: pair.background, color: pair.color }}
      >
        Aa
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[0.875em] leading-snug font-medium">
          {markdown.inline(pair.label)}
        </div>
        <div className={`${AROUND} truncate font-mono`}>
          {pair.color} on {pair.background}
        </div>
        {pair.note && (
          <div className={AROUND}>{markdown.inline(pair.note)}</div>
        )}
      </div>
      <span className="reply-pick-tag shrink-0 tabular-nums">
        {grade === "Fails" && <WarningIcon weight="fill" />}
        {ratioText(ratio)} · {grade}
      </span>
    </div>
  );
}

/**
 * A palette block: a tile per color, its name and value under it, and a row
 * per text color on a background with the contrast ratio worked out here,
 * since a model's own arithmetic for it is unreliable. A line whose colors
 * the browser doesn't read is drawn as Markdown under the rest, as is any
 * line that is neither.
 */
export function PaletteBlock({
  code,
  isArriving,
}: {
  code: string;
  isArriving: boolean;
}) {
  const markdown = useReplyMarkdown();
  const { entries, rest } = parsePalette(completeLines(code, isArriving));

  const tiles: Read[] = [];
  const pairs: Pair[] = [];
  const unread: string[] = [];
  for (const entry of entries) {
    const rgba = readColor(entry.color);
    const backgroundRgba = entry.background
      ? readColor(entry.background)
      : undefined;
    if (!rgba || (entry.background && !backgroundRgba)) {
      unread.push(entry.line);
    } else if (entry.background && backgroundRgba) {
      pairs.push({
        ...entry,
        background: entry.background,
        backgroundRgba,
        rgba,
      });
    } else {
      tiles.push({ ...entry, rgba });
    }
  }
  const after = [...unread, ...rest];

  if (tiles.length === 0 && pairs.length === 0) {
    return isArriving || after.length === 0 ? null : (
      <>{markdown.block(after.join("\n"))}</>
    );
  }

  return (
    <>
      <div
        className="not-prose my-[1.5em] space-y-[1.25em] first:mt-0 last:mb-0"
        data-slot="palette"
      >
        {tiles.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5em,1fr))] gap-x-[1em] gap-y-[1.25em]">
            {tiles.map((entry, index) => (
              <Tile entry={entry} key={index} />
            ))}
          </div>
        )}
        {pairs.length > 0 && (
          <div>
            {pairs.map((pair, index) => (
              <PairRow key={index} pair={pair} />
            ))}
          </div>
        )}
      </div>
      {after.length > 0 && markdown.block(after.join("\n"))}
    </>
  );
}
