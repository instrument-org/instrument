import { cn } from "@/client/lib/utils";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { type ComponentProps } from "react";

const BUBBLE =
  "flex max-w-[80%] min-w-0 items-center gap-1.5 rounded-2xl rounded-br-md px-3.5 py-2 text-sm";

/**
 * A scheduled run as a message on the person's side: gray, since nobody
 * typed it, with a clock before its name. `sent` is a run that opened a
 * turn; `waiting` is the next one, dashed until it sends, and pressable.
 */
export function ScheduleBubble({
  className,
  faded = false,
  look,
  name,
  ...props
}: ComponentProps<"button"> & {
  /** Paused, or with no run left: the waiting bubble fades. */
  faded?: boolean;
  look: "sent" | "waiting";
  name: string;
}) {
  const inner = (
    <>
      <ClockIcon className="size-[15px] shrink-0 text-foreground/55" />
      <span className="min-w-0 truncate">{name}</span>
    </>
  );
  if (look === "sent") {
    return (
      <div className={cn(BUBBLE, "bg-foreground/6 text-foreground", className)}>
        {inner}
      </div>
    );
  }
  return (
    <button
      className={cn(
        BUBBLE,
        "border-[1.5px] border-dashed border-foreground/20 text-foreground/75 outline-none hover:bg-foreground/4 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-foreground/5",
        faded && "opacity-45",
        className,
      )}
      type="button"
      {...props}
    >
      {inner}
    </button>
  );
}
