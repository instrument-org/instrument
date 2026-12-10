import { cn } from "@/client/lib/utils";

import { completeLines } from "./parse-body";
import { parseNumbers } from "./parse-numbers";
import { useReplyMarkdown } from "./reply-markdown-context";

// As many columns as there are figures, so a row never ends on a gap, held
// to a figure's width so two do not sit a column apart. Three stack until a
// row fits them, and four pair up two by two, so none is left alone on a row.
const COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "max-w-128 grid-cols-2",
  3: "grid-cols-1 @[30rem]:grid-cols-3",
  4: "grid-cols-2 @[41rem]:grid-cols-4",
};
const MORE_COLUMNS = "grid-cols-2 @[30rem]:grid-cols-3";

// The one style for every word around a figure, its label and its note alike.
const AROUND = "text-[0.8125em] leading-snug text-muted-foreground";

/**
 * A numbers block: a few key figures set large enough to read at a glance,
 * in two kinds of text and no more: the figure, and small muted words for
 * its label over it and its note under it. A block with a value that has no
 * figure in it ("about a third") is drawn whole as rows at the text's size,
 * a label beside each value, so one block never mixes the two sizes. Nothing
 * around them: no box, rule, color or icon.
 */
export function NumbersBlock({
  code,
  isArriving,
}: {
  code: string;
  isArriving: boolean;
}) {
  const markdown = useReplyMarkdown();
  const { figures, rest } = parseNumbers(completeLines(code, isArriving));

  if (figures.length === 0) {
    return isArriving || rest.length === 0 ? null : (
      <>{markdown.block(rest.join("\n"))}</>
    );
  }

  const asRows = figures.some((figure) => figure.isWords);

  return (
    <>
      <div className="not-prose @container my-[1.5em] first:mt-0 last:mb-0">
        {asRows ? (
          <dl
            className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-[1.5em] gap-y-[0.5em]"
            data-slot="numbers"
          >
            {figures.map((figure, index) => (
              <div className="col-span-2 grid grid-cols-subgrid" key={index}>
                <dt className="text-muted-foreground">
                  {markdown.inline(figure.label)}
                </dt>
                <dd className="min-w-0">
                  {markdown.inline(figure.value)}
                  {figure.note && (
                    <span className="text-muted-foreground">
                      {" "}
                      {markdown.inline(figure.note)}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <dl
            className={cn(
              "grid gap-x-[1.5em] gap-y-[1.25em]",
              COLUMNS[figures.length] ?? MORE_COLUMNS,
            )}
            data-slot="numbers"
          >
            {figures.map((figure, index) => (
              <div className="flex min-w-0 flex-col" key={index}>
                <dt className={AROUND}>{markdown.inline(figure.label)}</dt>
                <dd className="mt-[0.125em] text-[1.5em] leading-tight font-medium tracking-tight tabular-nums">
                  {markdown.inline(figure.value)}
                </dd>
                {figure.share !== undefined && (
                  <dd
                    aria-hidden
                    className="mt-[0.5em] h-[0.3125em] max-w-48 overflow-hidden rounded-full bg-foreground/8"
                  >
                    <div
                      className="h-full rounded-full bg-foreground/60"
                      style={{ width: `${figure.share * 100}%` }}
                    />
                  </dd>
                )}
                {figure.note && (
                  <dd className={cn(AROUND, "mt-[0.25em]")}>
                    {markdown.inline(figure.note)}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        )}
      </div>
      {rest.length > 0 && markdown.block(rest.join("\n"))}
    </>
  );
}
