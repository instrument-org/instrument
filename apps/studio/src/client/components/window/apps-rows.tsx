import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { pressShortcut } from "@/client/components/window/drag/press-bookmark";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { cn } from "@/client/lib/utils";
import { type AppCategory } from "@instrument-org/shared/app-directory";
import { AirplaneTiltIcon } from "@phosphor-icons/react/AirplaneTilt";
import { BankIcon } from "@phosphor-icons/react/Bank";
import { BooksIcon } from "@phosphor-icons/react/Books";
import { CalendarDotsIcon } from "@phosphor-icons/react/CalendarDots";
import { CarProfileIcon } from "@phosphor-icons/react/CarProfile";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { ChartBarIcon } from "@phosphor-icons/react/ChartBar";
import { CheckSquareIcon } from "@phosphor-icons/react/CheckSquare";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { ConfettiIcon } from "@phosphor-icons/react/Confetti";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react/EnvelopeSimple";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { ForkKnifeIcon } from "@phosphor-icons/react/ForkKnife";
import { GameControllerIcon } from "@phosphor-icons/react/GameController";
import { HandshakeIcon } from "@phosphor-icons/react/Handshake";
import { HeartbeatIcon } from "@phosphor-icons/react/Heartbeat";
import { HouseIcon } from "@phosphor-icons/react/House";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { LightningIcon } from "@phosphor-icons/react/Lightning";
import { MegaphoneIcon } from "@phosphor-icons/react/Megaphone";
import { NotePencilIcon } from "@phosphor-icons/react/NotePencil";
import { PaletteIcon } from "@phosphor-icons/react/Palette";
import { ShoppingBagIcon } from "@phosphor-icons/react/ShoppingBag";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { StorefrontIcon } from "@phosphor-icons/react/Storefront";
import { UsersThreeIcon } from "@phosphor-icons/react/UsersThree";
import { XIcon } from "@phosphor-icons/react/X";
import {
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";

/** How many of a category's apps its shelf shows: three down each of three columns. */
export const SHELF_SHOWN = 9;

/** How many columns of rows the Apps page draws. */
export type RowColumnCount = 1 | 2 | 3;

/**
 * The narrowest the Apps page's column is drawn three across at, in layout
 * pixels: its widest (`max-w-5xl`), since any narrower cuts a row's line to a
 * word or two.
 */
const THREE_ACROSS_WIDTH = 1024;

/** The narrowest the Apps page's column is drawn two across at, in layout pixels. */
const TWO_ACROSS_WIDTH = 600;

/**
 * What `read` makes of the width of the element `ref` holds, in layout pixels
 * (`offsetWidth`), followed as the width
 * changes. A width that reads the same draws nothing again, so a count of
 * columns holds still while a rail slides. `read` gets zero until the element
 * is measured, and where nothing lays it out.
 */
export function useFromLayoutWidth<Value extends number>(
  ref: RefObject<HTMLElement | null>,
  read: (width: number) => Value,
): Value {
  const [value, setValue] = useState(() => read(0));
  const readNow = useEffectEvent(read);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    setValue(readNow(element.offsetWidth));
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      setValue(readNow(element.offsetWidth));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return value;
}

/** How many columns of rows a page this wide draws: three, two, or one beside a chat. Three while it is unmeasured. */
export function rowColumnsFor(width: number): RowColumnCount {
  if (width === 0 || width >= THREE_ACROSS_WIDTH) {
    return 3;
  }
  return width >= TWO_ACROSS_WIDTH ? 2 : 1;
}

/** Grid columns for each count, written out whole so Tailwind finds them. */
const GRID_COLUMNS = {
  1: "",
  2: "grid-cols-2",
  3: "grid-cols-3",
} satisfies Record<RowColumnCount, string>;

/**
 * Rows in columns, a hairline under each but the last of its column: filled
 * down each column in turn (a shelf, a category), or across each line in
 * turn (`across`, a search's results, best first).
 */
export function RowColumns({
  across = false,
  columns,
  rows,
}: {
  across?: boolean;
  columns: RowColumnCount;
  rows: ((isLast: boolean) => ReactNode)[];
}) {
  if (across) {
    const lastLine = Math.floor((rows.length - 1) / columns);
    return (
      <div
        className={cn(
          "grid gap-x-8",
          // The row above one under the pointer is a whole line back.
          columns === 3
            ? "grid-cols-3 [&>*:has(+*+*+*:hover)_[data-row-edge]]:border-transparent"
            : columns === 2
              ? "grid-cols-2 [&>*:has(+*+*:hover)_[data-row-edge]]:border-transparent"
              : HIDE_EDGE_ABOVE_HOVER,
        )}
      >
        {rows.map((row, index) =>
          row(Math.floor(index / columns) === lastLine),
        )}
      </div>
    );
  }
  const perColumn = Math.ceil(rows.length / columns);
  return (
    <div className={cn("grid gap-x-8", GRID_COLUMNS[columns])}>
      {Array.from({ length: columns }, (_, column) => {
        const inColumn = rows.slice(
          column * perColumn,
          (column + 1) * perColumn,
        );
        return (
          <div className={cn("min-w-0", HIDE_EDGE_ABOVE_HOVER)} key={column}>
            {inColumn.map((row, index) => row(index === inColumn.length - 1))}
          </div>
        );
      })}
    </div>
  );
}

/** The hairline over a row under the pointer goes with its own, so its hover isn't cut by a line. */
const HIDE_EDGE_ABOVE_HOVER =
  "[&>*:has(+*:hover)_[data-row-edge]]:border-transparent";

/**
 * One app as a row: its icon on its plate, its name over a quiet line, and
 * at its end what it offers (Open, Set up), the hairline under the words.
 * A press on the row opens `href` where the row has one, as a link does (a
 * Cmd-click in a tab of its own, dragged a link to it); `onPress` alone
 * otherwise.
 */
export function AppRow({
  end,
  href,
  icon,
  isLast,
  label,
  line,
  name,
  onClose,
  onPress,
}: {
  end?: ReactNode;
  /** The app's page in Instrument, which a press opens. */
  href?: string;
  icon: ReactNode;
  isLast: boolean;
  /** What the row's press is called, where its name alone does not say it. */
  label?: string;
  line: ReactNode;
  name: string;
  /** Takes the row away, from a close shown under the pointer. */
  onClose?: () => void;
  onPress: () => void;
}) {
  const opens = useOpenGestures(
    href === undefined
      ? { href: "", kind: "screen" }
      : { href, kind: "screen" },
  );
  const edge = cn(
    "h-full border-b",
    isLast ? "border-transparent" : "border-border",
  );
  return (
    <div
      // A search can list over 1,700 of these. One out of view skips the styles
      // and layout of what is in it, at the height every row has, and the
      // clip margin leaves room for its focus ring. Nothing in it may be a size
      // container (docs/follow-ups/electron-container-recalc-crash.md).
      className="group/row -mx-2 flex h-15 items-center rounded-lg px-2 [contain-intrinsic-size:auto_--spacing(15)] [content-visibility:auto] [overflow-clip-margin:4px] hover:bg-foreground/4 [&:hover_[data-row-edge]]:border-transparent"
    >
      <button
        aria-label={label}
        className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
        {...(href === undefined
          ? { onClick: onPress }
          : opens.opening(onPress))}
        onPointerDown={(event) => {
          if (href !== undefined) {
            pressShortcut(event, { href, title: name });
          }
        }}
        type="button"
      >
        <span className="shrink-0">{icon}</span>
        <span
          className={cn("flex min-w-0 flex-1 flex-col justify-center", edge)}
          data-row-edge
        >
          <span className="truncate text-sm leading-5 font-medium">{name}</span>
          <span className="truncate text-[12.5px] leading-4.5 text-muted-foreground">
            {line}
          </span>
        </span>
      </button>
      {end === undefined && onClose === undefined ? null : (
        <span
          className={cn("flex shrink-0 items-center gap-1 pl-3", edge)}
          data-row-edge
        >
          {onClose === undefined ? null : (
            <ToolbarTooltip label="Remove from list">
              <Button
                aria-label={`Remove ${name} from list`}
                className="size-7 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                onClick={onClose}
                size="icon-sm"
                variant="ghost-muted"
              >
                <XIcon />
              </Button>
            </ToolbarTooltip>
          )}
          {end}
        </span>
      )}
    </div>
  );
}

/** A row's pill at its end: Open for an app the person has, Set up for one ready to be. */
export function RowPill({
  children,
  ...rest
}: Omit<ComponentProps<"button">, "className" | "type">) {
  return (
    <Button
      className="h-7 rounded-full px-3 text-[13px]"
      size="xs"
      variant="default"
      {...rest}
    >
      {children}
    </Button>
  );
}

/** A list's heading on the page, with the way to all of it at its end. */
export function ShelfHead({
  all,
  children,
}: {
  all?: { count: number; onPress: () => void } | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="text-[15px] leading-6 font-medium text-foreground/75">
        {children}
      </h2>
      {all === undefined ? null : <AllLink {...all} />}
    </div>
  );
}

/** The way from a list's first few to all of it, by its count. */
export function AllLink({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  return (
    <button
      className="inline-flex shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground hover:text-foreground"
      onClick={onPress}
      type="button"
    >
      All {count}
      <CaretRightIcon className="size-3 opacity-60" />
    </button>
  );
}

/** A group of shelves under its name in the page's serif. */
export function ShelfGroup({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  return (
    <section className="pt-2">
      <h2 className="font-serif text-2xl leading-tight font-normal tracking-tight">
        {title}
      </h2>
      <div className="mt-5 space-y-8 [&>:not(:first-child)]:border-t [&>:not(:first-child)]:border-border [&>:not(:first-child)]:pt-7">
        {children}
      </div>
    </section>
  );
}

/** Gray rows holding a list's place while it is on its way. */
export function RowSkeletons({
  columns,
  count,
}: {
  columns: RowColumnCount;
  count: number;
}) {
  return (
    <RowColumns
      columns={columns}
      rows={Array.from({ length: count }, (_, index) => (isLast: boolean) => (
        <div className="flex h-15 items-center gap-3" key={index}>
          <Skeleton className="size-10 shrink-0 rounded-[28%]" />
          <span
            className={cn(
              "flex h-full min-w-0 flex-1 flex-col justify-center gap-1.5 border-b",
              isLast ? "border-transparent" : "border-border",
            )}
          >
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-2.5 w-2/3" />
          </span>
        </div>
      ))}
    />
  );
}

/** Four icons in a 2×2 pile on one plate, standing for the rest of a list. */
export function IconPile({ children }: { children: ReactNode }) {
  return (
    <span className="grid size-10 grid-cols-2 gap-0.75 rounded-[28%] bg-foreground/7 p-1.5 [&>*]:size-full">
      {children}
    </span>
  );
}

/** A category's color and glyph on its card. */
const CATEGORY_LOOK: Record<
  AppCategory,
  {
    color: string;
    Glyph: ComponentType<{ className?: string; weight?: "duotone" }>;
  }
> = {
  ai: { color: "#7c3aed", Glyph: SparkleIcon },
  automation: { color: "#d97706", Glyph: LightningIcon },
  calendar: { color: "#dc2626", Glyph: CalendarDotsIcon },
  cars: { color: "#475569", Glyph: CarProfileIcon },
  data: { color: "#0284c7", Glyph: ChartBarIcon },
  design: { color: "#9333ea", Glyph: PaletteIcon },
  developer: { color: "#475569", Glyph: CodeIcon },
  entertainment: { color: "#e11d48", Glyph: FilmSlateIcon },
  files: { color: "#0284c7", Glyph: FolderSimpleIcon },
  food: { color: "#ea580c", Glyph: ForkKnifeIcon },
  games: { color: "#4f46e5", Glyph: GameControllerIcon },
  health: { color: "#dc2626", Glyph: HeartbeatIcon },
  home: { color: "#0d9488", Glyph: HouseIcon },
  life: { color: "#c026d3", Glyph: ConfettiIcon },
  mail: { color: "#2563eb", Glyph: EnvelopeSimpleIcon },
  marketing: { color: "#ca8a04", Glyph: MegaphoneIcon },
  money: { color: "#059669", Glyph: BankIcon },
  notes: { color: "#d97706", Glyph: NotePencilIcon },
  passwords: { color: "#1d4ed8", Glyph: KeyIcon },
  research: { color: "#b45309", Glyph: BooksIcon },
  sales: { color: "#ea580c", Glyph: HandshakeIcon },
  shopping: { color: "#db2777", Glyph: ShoppingBagIcon },
  social: { color: "#2563eb", Glyph: UsersThreeIcon },
  stores: { color: "#16a34a", Glyph: StorefrontIcon },
  tasks: { color: "#dc2626", Glyph: CheckSquareIcon },
  travel: { color: "#0891b2", Glyph: AirplaneTiltIcon },
};

/**
 * A category as a card at the page's foot: its glyph in its color on a tint
 * of it, its name, and the names of its three most used apps. Pressing it
 * opens the category as a page.
 */
export function CategoryCard({
  category,
  label,
  names,
  onOpen,
}: {
  category: AppCategory;
  label: string;
  names: string[];
  onOpen: () => void;
}) {
  const { color, Glyph } = CATEGORY_LOOK[category];
  return (
    <button
      aria-label={label}
      className="flex h-18 min-w-0 items-center gap-3.5 rounded-2xl px-4 text-left transition-[filter] duration-200 hover:brightness-[0.97] dark:hover:brightness-110"
      onClick={onOpen}
      style={{
        background: `color-mix(in srgb, ${color} 10%, var(--color-card))`,
      }}
      type="button"
    >
      <span
        className="shrink-0"
        style={{
          color: `light-dark(${color}, color-mix(in srgb, ${color} 68%, white))`,
        }}
      >
        {/* The duotone's fill a little stronger than Phosphor draws it, so it
            reads on the tint. */}
        <Glyph className="size-8 [&_[opacity]]:opacity-34" weight="duotone" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm leading-5 font-medium">
          {label}
        </span>
        <span className="block truncate text-[12.5px] leading-4.5 text-muted-foreground">
          {names.join(", ")}
        </span>
      </span>
    </button>
  );
}
