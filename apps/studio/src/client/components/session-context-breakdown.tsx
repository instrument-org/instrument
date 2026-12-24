import { formatNumber } from "@/client/lib/format-number";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { cn } from "@/client/lib/utils";
import { type AIGatewayModel } from "@instrument-org/ai-gateway/client";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { ArrowsOutSimpleIcon } from "@phosphor-icons/react/ArrowsOutSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery } from "@tanstack/react-query";
import { timeOfDay } from "@/client/lib/date-words";
import { displayLocale } from "@/client/lib/display-locale";
import { isToday } from "date-fns/isToday";
import { useState } from "react";

import { runWindowCommand } from "./window/use-window-commands";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type ContextBreakdown =
  RPCOutput["workspace"]["session"]["contextBreakdown"];
export type ContextLimit = NonNullable<ContextBreakdown["limit"]>;
export type ContextPartKind = NonNullable<
  ContextBreakdown["parts"]
>[number]["kind"];
type Part = NonNullable<ContextBreakdown["parts"]>[number];

export const CONTEXT_PARTS: Record<
  ContextPartKind,
  { color: string; label: string }
> = {
  instructions: {
    color: "bg-gray-700 dark:bg-gray-200",
    label: "Instructions",
  },
  tools: { color: "bg-gray-500 dark:bg-gray-400", label: "Tools" },
  setup: {
    color: "bg-gray-300 dark:bg-gray-600",
    label: "Apps, skills and folders",
  },
  memories: { color: "bg-warning-300", label: "Memories" },
  messages: { color: "bg-brand-500", label: "Messages" },
  toolResults: { color: "bg-dev-400", label: "Tool results" },
  images: { color: "bg-error-300", label: "Images" },
};

/** The parts every request starts with, whatever the chat says. */
export const EVERY_MESSAGE_PARTS = new Set<ContextPartKind>([
  "instructions",
  "tools",
  "setup",
  "memories",
]);

/** At or past this share of the limit the ring turns red and the popover offers a new chat. */
export const NEARLY_FULL = 0.9;

/** What the session's count and limit read (`session.live.contextTokens`). */
type Counted = Pick<
  ContextBreakdown,
  "inputTokens" | "limit" | "modelName" | "nextModel"
>;

/**
 * What the chat's next request is made of, read while the popover is open:
 * the parts against the limit the agent makes room at, in the set every
 * message carries and the set this chat adds.
 */
export function SessionContextBreakdown({
  counted,
  id,
  model,
  onShowDetails,
  selectedSessionId,
}: {
  counted: Counted;
  id: ChatId;
  model?: AIGatewayModel.Type;
  onShowDetails: () => void;
  selectedSessionId: StoreId.Session;
}) {
  const [hovered, setHovered] = useState<ContextPartKind>();
  const { data } = useQuery(
    rpcClient.workspace.session.live.contextBreakdown.experimental_liveOptions({
      input: {
        id,
        ...(model && { modelURI: model.uri }),
        sessionId: selectedSessionId,
      },
    }),
  );

  const tokens = counted.inputTokens;
  const { limit } = counted;
  const modelName = counted.modelName ?? model?.name;
  const parts = (data?.parts ?? []).filter((part) => part.tokens > 0);
  const ratio = limit === undefined ? undefined : tokens / limit.tokens;
  const nearlyFull = ratio !== undefined && ratio >= NEARLY_FULL;
  const lines = [
    data?.rollover && rolloverLine(data.rollover),
    data?.next && nextLine(data.next),
    limit && limitLine(limit, modelName),
    limit === undefined && "This provider doesn’t share model limits.",
    counted.nextModel && nextModelLine(counted.nextModel),
  ].filter((line) => typeof line === "string");

  return (
    <div className="flex flex-col text-sm">
      <div className="flex h-5 items-center gap-2">
        <span className="flex-1 font-medium">Context</span>
        <span className="font-medium tabular-nums">
          {ratio === undefined ? formatNumber(tokens) : percentOf(ratio)}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Show details"
              className="-my-1 -mr-1.5 size-7 text-muted-foreground hover:text-foreground"
              onClick={onShowDetails}
              size="icon-sm"
              variant="ghost"
            >
              <ArrowsOutSimpleIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Show details</TooltipContent>
        </Tooltip>
      </div>
      <div className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
        {limit === undefined
          ? "As of the last reply"
          : `${formatNumber(tokens)} of ${formatNumber(limit.tokens)}`}
        {modelName && ` · ${modelName}`}
      </div>

      <ContextBar
        className="mt-3 h-3"
        hovered={hovered}
        onHover={setHovered}
        parts={parts}
        scale={limit?.tokens ?? tokens}
        tokens={tokens}
      />

      {parts.length > 0 && (
        <PartRows
          free={limit && Math.max(0, limit.tokens - tokens)}
          hovered={hovered}
          onHover={setHovered}
          onOpen={onShowDetails}
          parts={parts}
        />
      )}

      {lines.length > 0 && (
        <>
          <div className="-mx-4 my-3 border-t border-foreground/8" />
          <div className="space-y-1.5">
            {lines.map((line) => (
              <p
                className="text-[13px] leading-5 text-muted-foreground"
                key={line}
              >
                {line}
              </p>
            ))}
          </div>
        </>
      )}
      {(nearlyFull || data?.next !== undefined) && (
        <div className="mt-3">
          <Button
            onClick={() => {
              runWindowCommand("newTab");
            }}
            size="xs"
            variant="outline"
          >
            <PlusIcon />
            New chat
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The parts as one bar: against the limit where there is one, so what is
 * left is the empty end, or dividing the total where there is none. With no
 * parts yet, one fill for the total.
 */
export function ContextBar({
  className,
  hovered,
  onHover,
  parts,
  scale,
  tokens,
}: {
  className?: string;
  hovered?: ContextPartKind | undefined;
  onHover?: (kind: ContextPartKind | undefined) => void;
  parts: Part[];
  /** What the whole bar stands for. */
  scale: number;
  tokens: number;
}) {
  const share = (count: number) =>
    `${Math.min(100, (count / Math.max(scale, 1)) * 100)}%`;
  return (
    <div
      className={cn(
        "flex gap-px overflow-hidden rounded-full bg-foreground/6",
        className,
      )}
      onMouseLeave={() => onHover?.(undefined)}
    >
      {parts.length > 0 ? (
        parts.map((part) => (
          <span
            className={cn(
              "block h-full shrink-0 transition-opacity",
              CONTEXT_PARTS[part.kind].color,
              hovered !== undefined && hovered !== part.kind && "opacity-35",
            )}
            key={part.kind}
            onMouseEnter={() => onHover?.(part.kind)}
            style={{ width: share(part.tokens) }}
          />
        ))
      ) : (
        <span
          className="block h-full bg-foreground/40"
          style={{ width: share(tokens) }}
        />
      )}
    </div>
  );
}

/** The parts by set, each set with its total, then what is left. */
function PartRows({
  free,
  hovered,
  onHover,
  onOpen,
  parts,
}: {
  /** What is left before the limit; none where there is no limit. */
  free: number | undefined;
  hovered: ContextPartKind | undefined;
  onHover: (kind: ContextPartKind | undefined) => void;
  onOpen: () => void;
  parts: Part[];
}) {
  const sets = [
    {
      label: "Every message",
      parts: parts.filter((part) => EVERY_MESSAGE_PARTS.has(part.kind)),
    },
    {
      label: "This chat",
      parts: parts.filter((part) => !EVERY_MESSAGE_PARTS.has(part.kind)),
    },
  ].filter((set) => set.parts.length > 0);
  return (
    <div className="mt-2" onMouseLeave={() => onHover(undefined)}>
      {sets.map((set) => (
        <div key={set.label}>
          <div className="mt-1.5 flex h-6 items-center text-xs font-medium text-muted-foreground">
            <span className="flex-1">{set.label}</span>
            <span className="tabular-nums">
              {formatNumber(set.parts.reduce((sum, p) => sum + p.tokens, 0))}
            </span>
          </div>
          {set.parts.map((part) => (
            <button
              className={cn(
                "-mx-2 flex h-6 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-left text-[13px]",
                hovered === part.kind && "bg-foreground/6",
              )}
              key={part.kind}
              onClick={onOpen}
              onFocus={() => {
                onHover(part.kind);
              }}
              onMouseEnter={() => {
                onHover(part.kind);
              }}
              type="button"
            >
              <span
                className={cn(
                  "size-2.5 shrink-0 rounded-[3px]",
                  CONTEXT_PARTS[part.kind].color,
                )}
              />
              <span className="min-w-0 flex-1 truncate">
                {CONTEXT_PARTS[part.kind].label}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {formatNumber(part.tokens)}
              </span>
            </button>
          ))}
        </div>
      ))}
      {free !== undefined && (
        <div className="mt-1 flex h-6 items-center gap-2 text-[13px] text-muted-foreground">
          <span className="size-2.5 shrink-0 rounded-[3px] bg-foreground/10" />
          <span className="flex-1">Free</span>
          <span className="tabular-nums">{formatNumber(free)}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Why room is made where it is, so a model that fits far more does not read
 * as running out early: what sets the point, from the same numbers the agent
 * acts on (`contextLimit`).
 */
export function limitLine(
  limit: ContextLimit,
  modelName: string | undefined,
): string {
  const fits =
    limit.window === undefined
      ? ""
      : `${modelName ?? "This model"} fits ${formatNumber(limit.window)} tokens. `;
  const at = `Instrument makes room at ${formatNumber(limit.tokens)}`;
  switch (limit.reason) {
    case "priceStep": {
      return `${fits}${at}, before longer requests cost more.`;
    }
    case "workingLimit": {
      return limit.workingLimit === undefined
        ? `${fits}${at}.`
        : `${fits}${at}, below the ${formatNumber(limit.workingLimit)} working limit.`;
    }
    case "replyReserve": {
      return `${fits}${at}, leaving space for the reply.`;
    }
  }
}

/**
 * A share of the limit, at most 100%: past the limit the next message makes
 * room first, so more than all of it is never what it sends.
 */
export function percentOf(ratio: number) {
  return `${Math.round(Math.min(ratio, 1) * 100)}%`;
}

/** Where the next message goes when that is another model than the one measured. */
export function nextModelLine(
  next: NonNullable<ContextBreakdown["nextModel"]>,
) {
  return next.limit
    ? `Your next message goes to ${next.name}, which makes room at ${formatNumber(next.limit.tokens)}.`
    : `Your next message goes to ${next.name}.`;
}

/** What the next message does first, when it makes room. */
export function nextLine(next: NonNullable<ContextBreakdown["next"]>) {
  return next === "rollover"
    ? "Older replies will be left out when you send your next message, to make room."
    : "Older tool results will be cleared when you send your next message, to make room.";
}

export function rolloverLine({
  at,
  droppedMessages,
  retainedUserMessages,
}: NonNullable<ContextBreakdown["rollover"]>): string {
  const when = isToday(at)
    ? `at ${timeOfDay(at)}`
    : `on ${at.toLocaleDateString(displayLocale, { dateStyle: "medium" })}`;
  const dropped =
    droppedMessages === 1
      ? "1 earlier message was"
      : `${droppedMessages} earlier messages were`;
  return `${dropped} left out ${when}, and ${retainedUserMessages} of yours carried over.`;
}
