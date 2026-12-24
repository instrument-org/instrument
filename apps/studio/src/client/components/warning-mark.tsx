import { cn } from "@/client/lib/utils";
import { WarningIcon } from "@phosphor-icons/react/Warning";

/** The amber mark a step, a task or a box that went wrong wears. */
export function WarningMark({ className }: { className?: string }) {
  return (
    <WarningIcon
      className={cn(
        "size-4 shrink-0 text-warning-700 dark:text-warning-300",
        className,
      )}
    />
  );
}
