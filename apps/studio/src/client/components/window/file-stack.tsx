import { FileVisual } from "@/client/components/extend/file-system-file-visual";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import {
  PileCard,
  type PilePose,
} from "@/client/components/extend/file-system-information";
import { useNaturalAspectRatio } from "@/client/components/extend/file-thumbnail";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { cn } from "@/client/lib/utils";
import { getFileType } from "@/shared/get-file-type";

/** A file or folder as the stack draws it, from what its row already has. */
export type StackItem = {
  contentType?: string;
  /** A folder's own icon, in place of the folder glyph. */
  glyphSrc?: string;
  hostPath: string;
  /** The file's own icon, an app's, drawn bare. */
  iconImageUrl?: string;
  kind: "file" | "folder";
  kindLabel: string;
  name: string;
  previewImageUrl?: string;
};

/** The stack's box, in units of the side of the square whose area each file's picture takes. */
const BOX = { height: 1.42, width: 1.62 };

/** A page's shape, width over height, for a file whose picture has not said its own. */
const PAGE_RATIO = 0.774;

/** The folder glyph's shape, and how much larger than a file one is drawn for the room around it. */
const FOLDER_RATIO = 64 / 50;
const FOLDER_SCALE = 1.12;

/** How two and three lie, the front one first. */
const POSES: Record<number, PilePose[]> = {
  2: [
    { rotate: 0, x: "8%", y: "5%" },
    { rotate: -9, x: "-9%", y: "-5%" },
  ],
  3: [
    { rotate: 0, x: "0%", y: "7%" },
    { rotate: 9, x: "12%", y: "-3.5%" },
    { rotate: -9, x: "-13%", y: "-7%" },
  ],
};

/** The same for files that are only their type's icon, further apart so each icon shows. */
const ICON_POSES: Record<number, PilePose[]> = {
  2: [
    { rotate: 0, x: "15%", y: "3.5%" },
    { rotate: -9, x: "-15%", y: "-1%" },
  ],
  3: [
    { rotate: 0, x: "0%", y: "3.5%" },
    { rotate: 9, x: "27.5%", y: "-1%" },
    { rotate: -9, x: "-27.5%", y: "-1%" },
  ],
};

/** How long a moving selection rests before the stack takes it up, so a sweep loads no picture it only passes. */
const STACK_REST_MS = 150;

/**
 * Three that show how varied `items` are, the front one first: a photo or
 * video, then another file, then a folder, before a second of any, and within
 * each one of every kind before a second. Otherwise in the order given.
 */
export function variedThree<Item>(
  items: readonly Item[],
  describe: (item: Item) => Pick<
    StackItem,
    "contentType" | "kind" | "kindLabel" | "name"
  > & {
    isPictured?: boolean;
  },
): Item[] {
  const groups = [0, 1, 2].map(() => ({
    kinds: new Set<string>(),
    pictured: [] as Item[],
    plain: [] as Item[],
    repeats: [] as Item[],
  }));
  for (const item of items) {
    const { contentType, isPictured, kind, kindLabel, name } = describe(item);
    const type = getFileType({
      filename: name,
      ...(contentType === undefined ? {} : { mimeType: contentType }),
    });
    const group =
      groups[
        kind === "folder" ? 2 : type === "image" || type === "video" ? 0 : 1
      ];
    if (!group) {
      continue;
    }
    const key = `${kindLabel}:${String(isPictured)}`;
    if (group.kinds.has(key)) {
      if (group.repeats.length < 3) {
        group.repeats.push(item);
      }
      continue;
    }
    group.kinds.add(key);
    (isPictured ? group.pictured : group.plain).push(item);
  }
  const queues = groups.map(({ pictured, plain, repeats }) => [
    ...pictured,
    ...plain,
    ...repeats,
  ]);
  return [0, 1, 2]
    .flatMap((round) =>
      queues.flatMap((queue) => queue.slice(round, round + 1)),
    )
    .slice(0, 3);
}

/** The few of several picked that stand for all of them in a `FileStack`, the front one first. */
export function stackOf<Item extends StackItem>(items: readonly Item[]) {
  return variedThree(items, (item) => ({
    ...item,
    isPictured: hasPicture(item),
  }));
}

function hasPicture({ iconImageUrl, previewImageUrl }: StackItem) {
  return iconImageUrl !== undefined || previewImageUrl !== undefined;
}

/**
 * Several files and folders as a small stack of what they are, the first
 * upright in front and up to two turned behind it. `className` gives its
 * width; everything in it is a share of that. It says nothing of its own: the
 * count beside it does.
 */
export function FileStack({
  className,
  isSmall = false,
  items,
}: {
  className: string;
  /** At an icon's size, where the soft shadow would be a smudge. */
  isSmall?: boolean;
  /** Two or three, from `stackOf`. */
  items: readonly StackItem[];
}) {
  const shown = useDebouncedValue(items, STACK_REST_MS);
  const isOnlyIcons = shown.every(
    (item) => item.kind === "file" && !hasPicture(item),
  );
  const poses = (isOnlyIcons ? ICON_POSES : POSES)[shown.length];
  return (
    <div
      aria-hidden
      className={cn("relative isolate shrink-0", className)}
      data-slot="file-stack"
      style={{ aspectRatio: BOX.width / BOX.height }}
    >
      {shown
        .map((item, at) => (
          <PileCard
            className={cn(isSmall && "drop-shadow-none")}
            key={item.hostPath}
            pose={poses?.[at]}
          >
            {item.kind === "folder" ? (
              <span
                className="flex"
                style={{ width: widthOf(FOLDER_RATIO, FOLDER_SCALE) }}
              >
                <FileSystemFolderGlyph
                  className="w-full"
                  {...(item.glyphSrc ? { src: item.glyphSrc } : {})}
                />
              </span>
            ) : (
              <StackedFile
                isSmall={isSmall}
                item={item}
                scale={isOnlyIcons ? 0.8 : 1}
              />
            )}
          </PileCard>
        ))
        .toReversed()}
    </div>
  );
}

/**
 * How wide something of a shape is, as a share of the stack: each takes the
 * same area, so a tall photo does not tower over a wide one, unless it is so
 * long that it would leave the box.
 */
function widthOf(ratio: number, scale: number) {
  const width = Math.sqrt(ratio) * scale;
  const height = scale / Math.sqrt(ratio);
  const fit = Math.min(
    1,
    (0.95 * BOX.width) / width,
    (0.95 * BOX.height) / height,
  );
  return `${((width * fit) / BOX.width) * 100}%`;
}

function StackedFile({
  isSmall,
  item,
  scale,
}: {
  isSmall: boolean;
  item: StackItem;
  scale: number;
}) {
  const { contentType, hostPath, iconImageUrl, name } = item;
  const previewImageUrl = item.previewImageUrl ?? iconImageUrl;
  const naturalRatio = useNaturalAspectRatio(previewImageUrl);
  const ratio = naturalRatio ?? (iconImageUrl ? 1 : PAGE_RATIO);
  const type = contentType === undefined ? {} : { contentType };
  return (
    <FileVisual
      className={cn(
        "border-foreground/15 bg-clip-padding",
        isSmall ? "rounded-xs" : "rounded-md",
      )}
      file={{
        ...type,
        key: hostPath,
        kind: "file",
        name,
        parentPath: "",
        path: hostPath,
        ...(previewImageUrl === undefined ? {} : { previewImageUrl }),
        previewIsIcon: iconImageUrl !== undefined,
      }}
      generic={
        <div className="grid size-full place-items-center bg-card">
          <FileTypeIcon className="size-[56%]" {...type} fileName={name} />
        </div>
      }
      previewAspectRatio={ratio}
      style={{ width: widthOf(ratio, scale) }}
    />
  );
}
