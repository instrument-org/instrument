import { cn } from "@/client/lib/utils";
import { type ComponentProps, type ReactNode } from "react";

/**
 * The one box a chat draws, for something Instrument made or did (a task, a
 * file, a memory) and for something it asks (an app to connect, a permission).
 * One tone and a thin edge, with nothing boxed inside it: what goes in it is
 * a `ChatBoxHead`, then `ChatBoxBody`s, then a `ChatBoxActions`, whose words
 * all start at one left edge.
 *
 * It fills its column up to 560px. One docked over the reply box is `isWide`,
 * as wide as the box it stands over, with its contents as far from its edges as
 * the reply box's words and buttons are from theirs: 12px, the border included.
 */
export function ChatBox({
  children,
  className,
  isWide = false,
  ...props
}: ComponentProps<"div"> & { isWide?: boolean }) {
  return (
    <div
      {...props}
      className={cn(
        "w-full min-w-0 chat-box py-3",
        isWide ? "px-2.75" : "max-w-140 px-3.5",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A box's icon, its title and what is under it. The icon stands bare in 20px,
 * drawn at 18px or as an app's own logo. A box with none starts its words at
 * its own edge.
 */
export function ChatBoxHead({
  children,
  className,
  end,
  icon,
  isCentered = false,
  title,
}: {
  /** What the title says more of: `ChatBoxLine`s. */
  children?: ReactNode;
  className?: string;
  /** What stands at the right edge: a time, a count, a way to close it. */
  end?: ReactNode;
  icon?: ReactNode;
  /** Sets `end` in the middle of the box's height rather than beside the title. */
  isCentered?: boolean;
  title: ReactNode;
}) {
  return (
    <div className={cn("flex min-w-0 items-start gap-2.5", className)}>
      {icon === undefined ? null : <ChatBoxIcon>{icon}</ChatBoxIcon>}
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5 font-medium text-pretty">{title}</div>
        {children}
      </div>
      {end !== undefined && (
        <div
          className={cn(
            "flex min-h-5 shrink-0 items-center gap-1.5 text-xs text-faint-foreground tabular-nums",
            isCentered && "self-center",
          )}
        >
          {end}
        </div>
      )}
    </div>
  );
}

/**
 * A box of one line, its buttons (`size="compact"`) beside its title. Where
 * they don't fit beside the whole title, they go under it at the right. One
 * with more under its title wraps those words first, down to 288px.
 */
export function ChatBoxLineWithActions({
  actions,
  children,
  icon,
  title,
}: {
  actions: ReactNode;
  /** What the title says more of: `ChatBoxLine`s. */
  children?: ReactNode;
  icon: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <ChatBoxHead
        className={children === undefined ? "flex-auto" : "flex-[1_1_18rem]"}
        icon={icon}
        title={title}
      >
        {children}
      </ChatBoxHead>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {actions}
      </div>
    </div>
  );
}

/** The 20px place a box's icon stands in, so the words beside it line up from box to box. */
export function ChatBoxIcon({ children }: { children: ReactNode }) {
  return (
    <span className="grid size-5 shrink-0 place-items-center text-muted-foreground [&>svg:not([class*='size-'])]:size-4.5">
      {children}
    </span>
  );
}

/** A line under a box's title. */
export function ChatBoxLine({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      {...props}
      className={cn(
        "mt-0.5 text-[13px] leading-5 text-pretty text-muted-foreground",
        className,
      )}
    />
  );
}

/** Anything between a box's head and its buttons, from the edge its words start at. */
export function ChatBoxBody({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("mt-3 ml-7.5 min-w-0", className)} />;
}

/**
 * A box's buttons (`size="compact"`), at the right edge with the filled one,
 * if any, last. `start` stands apart at the left. Where they don't fit on one
 * line, the buttons go to a second together.
 */
export function ChatBoxActions({
  children,
  className,
  start,
}: {
  children: ReactNode;
  className?: string;
  start?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mt-3 ml-7.5 flex flex-wrap items-center gap-1.5",
        className,
      )}
    >
      {start !== undefined && (
        <div className="flex min-w-0 items-center gap-1.5">{start}</div>
      )}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        {children}
      </div>
    </div>
  );
}
