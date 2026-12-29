import { cn } from "@/client/lib/utils";
import * as React from "react";

import type {
  FileSystemEntry,
  FileSystemFileItem,
  FileSystemIndex,
} from "./file-system-types";
import {
  dateSpanForms,
  formatByteSize,
  timestampForms,
} from "./file-system-format";
import { FileSystemFolderGlyph } from "./file-system-icons";
import { FittedFileVisual } from "./file-system-file-visual";
import { InlineScrollArea2 } from "./file-system-scroll-area";

/**
 * How the last few picked lie in the pile, back to front: the one on top
 * almost square, each under it turned a little the other way and nudged
 * aside, the way the Finder's preview piles a selection.
 */
const STACK_POSES: PilePose[] = [
  { rotate: 9, x: "1.5rem", y: "-0.75rem" },
  { rotate: -8, x: "-1.25rem", y: "-0.25rem" },
  { rotate: -1, x: "0rem", y: "0.25rem" },
];
/** How one card lies in a pile: its turn in degrees, and how far it is nudged from the middle, a percentage being of the pile's own size. */
export type PilePose = { rotate: number; x: string; y: string };
/** One file or folder in a pile of them, turned and nudged from the pile's middle. The pile is the positioned box it is in. */
export function PileCard({
  className,
  pose,
  ...props
}: React.ComponentProps<"div"> & { pose: PilePose | undefined }) {
  return (
    <div
      className={cn(
        "absolute inset-0 flex items-center justify-center drop-shadow-md",
        className,
      )}
      style={
        pose
          ? {
              transform: `translate(${pose.x}, ${pose.y}) rotate(${pose.rotate}deg)`,
            }
          : undefined
      }
      {...props}
    />
  );
}
/**
 * Several selected, where one file's preview stands and laid out as it is,
 * so nothing moves between picking one and picking more: the last few picked
 * as a loose pile in the picture's place, the newest on top and each drawn as
 * the pane draws it alone; how many, of what, and how large under it; and the
 * span of their dates where one file's dates go.
 */
export function FileSystemSelectionStack({
  draggable,
  entries,
  renderFileStage,
}: {
  draggable: boolean;
  entries: FileSystemEntry[];
  renderFileStage?: (file: FileSystemFileItem) => React.ReactNode;
}) {
  const shown = entries.slice(-STACK_POSES.length);
  const poses = STACK_POSES.slice(-shown.length);
  const files = entries.filter((entry) => entry.kind === "file");
  const folderCount = entries.length - files.length;
  const kinds = [
    folderCount > 0 &&
      `${folderCount} ${folderCount === 1 ? "folder" : "folders"}`,
    files.length > 0 &&
      `${files.length} ${files.length === 1 ? "document" : "documents"}`,
  ].filter(Boolean);
  const sizes = files.flatMap((file) =>
    file.size === undefined ? [] : [file.size],
  );
  const totalSize =
    sizes.length > 0
      ? formatByteSize(sizes.reduce((sum, size) => sum + size, 0))
      : null;
  const rows: InformationRow[] = [];
  const created = dateSpanForms(entries.map((entry) => entry.createdAt));
  const updated = dateSpanForms(entries.map((entry) => entry.updatedAt));
  if (created) rows.push(["Created", created]);
  if (updated) rows.push(["Modified", updated]);
  return (
    <InlineScrollArea2
      className="min-w-40 flex-1 contain-inline-size"
      orientation="vertical"
      viewportClassName="flex justify-center p-4"
    >
      <div className="mx-auto flex w-full max-w-xl flex-col items-stretch gap-3">
        {/* The picture's own room: as tall as one file's is let grow. */}
        <div className="relative mx-auto h-96 w-full max-w-sm shrink-0">
          {shown.map((entry, at) => (
            // Each card drags the whole selection out, as a selected row
            // does.
            <PileCard
              data-file-system-item={entry.path}
              draggable={draggable}
              key={entry.path}
              pose={poses[at]}
            >
              {entry.kind === "folder" ? (
                <FileSystemFolderGlyph
                  className="h-48 w-auto"
                  src={entry.glyphSrc}
                />
              ) : (
                // Short of the pane's width, for the corners the turn swings
                // out.
                <div className="flex w-60 max-w-4/5 justify-center">
                  {renderFileStage?.(entry) ?? (
                    <FittedFileVisual
                      box={{ height: 20, width: 15 }}
                      file={entry}
                      pageClassName="w-60"
                    />
                  )}
                </div>
              )}
            </PileCard>
          ))}
        </div>
        <div className="text-center">
          <div className="text-sm font-semibold">{entries.length} items</div>
          <div className="text-xs text-muted-foreground">
            {kinds.join(", ")}
            {totalSize ? ` - ${totalSize}` : null}
          </div>
        </div>
        <FileSystemInformationRows rows={rows} />
      </div>
    </InlineScrollArea2>
  );
}
export function FileSystemInformation({
  entry,
  index,
}: {
  entry: FileSystemEntry;
  index: FileSystemIndex;
}) {
  const rows: InformationRow[] = [];
  const created = timestampForms(entry.createdAt);
  const updated = timestampForms(entry.updatedAt);
  if (created) rows.push(["Created", created]);
  if (updated) rows.push(["Modified", updated]);
  // A file's size is already beside its kind, under its name.
  if (entry.kind === "folder") {
    const childCount = index.children.get(entry.path)?.length;
    if (childCount !== undefined) {
      rows.push(["Items", [`${childCount}`]]);
    }
  }
  return <FileSystemInformationRows rows={rows} />;
}
/** A label and its value, written each way it can be, the fullest first. */
type InformationRow = [label: string, forms: string[]];
/**
 * The Information table under a preview: a label and its value per row.
 *
 * Each value is drawn as the fullest of its forms that fits on one line in
 * the room beside its label, the way the Finder's preview writes a date in
 * words, then in numbers, then without its time as the pane narrows. The
 * rows step down together, so Created and Modified are never written two
 * ways, and where a row's last form doesn't fit it wraps as it must.
 *
 * Every form is laid out unseen and out of the flow beside its value, so one
 * reading gives each one's width and a resize settles without trying them
 * in turn. A value
 * takes the room its row has left whatever it draws, so choosing a form
 * never changes the room it is chosen for.
 */
function FileSystemInformationRows({ rows }: { rows: InformationRow[] }) {
  const table = React.useRef<HTMLDListElement>(null);
  // How many forms down from the fullest every row is written.
  const [step, setStep] = React.useState(0);
  const written = rows.map(([, forms]) => forms.join("\n")).join("\n\n");
  React.useLayoutEffect(() => {
    const element = table.current;
    if (!element) return;
    const fit = () => {
      const steps = [...element.children].map((row) => {
        const room = row.querySelector("dd")?.getBoundingClientRect().width;
        const widths = [...row.querySelectorAll("[data-form]")].map(
          (form) => form.getBoundingClientRect().width,
        );
        // Half a pixel for widths that round apart.
        const first = widths.findIndex((width) => width <= (room ?? 0) + 0.5);
        return first === -1 ? widths.length - 1 : first;
      });
      setStep(Math.max(0, ...steps));
    };
    fit();
    const resizes = new ResizeObserver(fit);
    resizes.observe(element);
    return () => {
      resizes.disconnect();
    };
  }, [written]);
  if (rows.length === 0) return null;
  return (
    <div className="border-t pt-3">
      <div className="mb-1.5 text-xs font-semibold">Information</div>
      <dl className="space-y-1" ref={table}>
        {rows.map(([label, forms]) => (
          <div
            className="relative flex items-baseline justify-between gap-3 text-xs"
            key={label}
          >
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 flex-1 text-right" suppressHydrationWarning>
              {forms[Math.min(step, forms.length - 1)]}
            </dd>
            {/* Beside the value, not in it, so the value's own text is only
                what it shows. */}
            {forms.map((form, at) => (
              <span
                aria-hidden
                className="invisible absolute top-0 right-0 whitespace-nowrap"
                data-form
                // In the order given, and two forms can read the same.
                key={at}
              >
                {form}
              </span>
            ))}
          </div>
        ))}
      </dl>
    </div>
  );
}
