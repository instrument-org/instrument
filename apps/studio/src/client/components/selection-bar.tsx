import { Button } from "@/client/components/ui/button";
import { displayLocale } from "@/client/lib/display-locale";
import { cn } from "@/client/lib/utils";

/**
 * How far a list's last row scrolls up to clear the bar at its foot: the
 * bar's 48px, the 24px under it, and 16px more.
 */
export const SELECTION_BAR_ROOM = 88;

/**
 * What a list's checked rows can do, floating at the foot of the list while
 * any are checked (`useCheckboxRange`), in reach however far down the
 * checking went: how many, Clear, and the one thing to do to them, which
 * stays off while it runs. What draws it places it at the foot of the pane
 * its list scrolls in, so it is where it was whatever the list's length: a
 * page of Settings in its foot (`SettingsPageFoot`), a pane that scrolls its
 * rows with `className` ("absolute inset-x-0").
 */
export function SelectionBar({
  action,
  className,
  count,
  detail,
  isActing,
  label,
  onAct,
  onClear,
}: {
  /** The button's words: “Delete”. */
  action: string;
  className?: string;
  count: number;
  /** What the checked rows come to, after the label: “2.54 GB”. Left out where the bar has no room for it. */
  detail?: string;
  /** What is checked, where the rows stand for something else: “Files from 3 chats”. “3 selected” without it. */
  label?: string;
  isActing: boolean;
  onAct: () => void;
  onClear: () => void;
}) {
  return (
    <div
      className={cn(
        "pointer-events-none bottom-6 z-10 flex justify-center",
        className,
      )}
    >
      <div className="pointer-events-auto flex h-12 items-center gap-1.5 rounded-xl bg-card pr-2 pl-4 text-sm shadow-float-md">
        {/* One line: the detail wraps under it, out of view, where the pane
            is too narrow for both. */}
        <span className="flex h-5 flex-wrap gap-x-1 overflow-hidden font-medium whitespace-nowrap tabular-nums">
          <span>
            {label ?? `${count.toLocaleString(displayLocale)} selected`}
          </span>
          {detail === undefined ? null : <span>· {detail}</span>}
        </span>
        <span aria-hidden className="mx-2 h-5 w-px bg-foreground/10" />
        <Button onClick={onClear} size="sm" variant="ghost-muted">
          Clear
        </Button>
        <Button
          // Dark mode sets the default button's words and their hover color of
          // its own, so the red is set for both, a step lighter than the
          // destructive red, which reads below AA on this button's fill.
          className="text-destructive dark:text-[color-mix(in_oklab,var(--destructive)_75%,white)] dark:not-disabled:hover:text-[color-mix(in_oklab,var(--destructive)_75%,white)]"
          disabled={isActing}
          onClick={onAct}
          size="sm"
        >
          {action}
        </Button>
      </div>
    </div>
  );
}
