import { cn } from "@/client/lib/utils";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { type ComponentProps, type ReactNode } from "react";

/**
 * A shelf of a start page, labeled with a quiet name on a hairline that
 * runs out to the column's edge. The browser's starting view and the Apps
 * place both read their heads in it, so recent pages are headed the same
 * wherever they are listed.
 *
 * An action, when there is one, waits at the hairline's end and shows only
 * while the head is under the pointer or the action has the keyboard, so a
 * shelf at rest, and one whose pages are being pressed, is its name and its
 * line and nothing more.
 *
 * A shelf that shows only the first of what it has says how many there are
 * at the hairline's end, always, as the way to the rest (`more`).
 *
 * A shelf whose name opens a page of its own draws the name as a button
 * with a caret (`opens`), as the side panel's headings are.
 */
export function PageSection({
  action,
  children,
  more,
  opens,
  title,
}: {
  action?: { icon: ReactNode; label: string; onPress: () => void };
  children: ReactNode;
  more?: { className?: string; label: string; onPress: () => void };
  opens?: Pick<
    ComponentProps<"button">,
    "onAuxClick" | "onClick" | "onContextMenu" | "onPointerDown"
  >;
  title: string;
}) {
  return (
    <section>
      {/* The head's own band, a little taller than its line for the pointer
          to find without moving anything around it. */}
      <div className="group/head -my-2 flex h-10 items-center gap-3">
        <h2 className="shrink-0 text-[13px] font-medium text-muted-foreground">
          {opens ? (
            // Out by its padding, so the name stays in line with the column.
            <button
              className="group/title -ml-2 flex h-6 cursor-default items-center gap-0.5 rounded-md px-2 hover:bg-foreground/6 hover:text-foreground"
              type="button"
              {...opens}
            >
              {title}
              <CaretRightIcon className="size-3 opacity-60 group-hover/title:opacity-100" />
            </button>
          ) : (
            title
          )}
        </h2>
        <span aria-hidden className="h-px flex-1 bg-border" />
        {more ? (
          <button
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[13px] text-muted-foreground hover:text-foreground",
              more.className,
            )}
            onClick={more.onPress}
            type="button"
          >
            {more.label}
            <CaretRightIcon className="size-3 opacity-60" />
          </button>
        ) : null}
        {action ? (
          // No width at rest, so the line runs out to the edge, and opened
          // under the pointer, the line drawing back to make room.
          <div className="-ml-3 flex max-w-0 shrink-0 justify-end overflow-hidden opacity-0 transition-[max-width,opacity] duration-200 group-hover/head:max-w-32 group-hover/head:opacity-100 has-focus-visible:max-w-32 has-focus-visible:opacity-100">
            <button
              className="ml-3 inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] whitespace-nowrap text-muted-foreground/70 hover:bg-accent/60 hover:text-muted-foreground"
              onClick={action.onPress}
              type="button"
            >
              {action.icon}
              {action.label}
            </button>
          </div>
        ) : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}
