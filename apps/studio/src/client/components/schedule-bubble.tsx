import { ClockIcon } from "@phosphor-icons/react/Clock";

/**
 * A scheduled run as a message on the person's side: gray, since nobody
 * typed it, with a clock before its name.
 */
export function ScheduleBubble({ name }: { name: string }) {
  return (
    <div className="flex max-w-[80%] min-w-0 items-center gap-1.5 rounded-2xl rounded-br-md bg-foreground/6 px-3.5 py-2 text-sm text-foreground">
      <ClockIcon className="size-[15px] shrink-0 text-foreground/55" />
      <span className="min-w-0 truncate">{name}</span>
    </div>
  );
}
