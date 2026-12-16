import { formatNumber } from "@/client/lib/format-number";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModel,
  modelDisplayName,
} from "@instrument-org/ai-gateway/client";
import { type StoreId, type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";

import {
  NEARLY_FULL,
  percentOf,
  SessionContextBreakdown,
} from "./session-context-breakdown";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { WindowContext } from "./window/context";
import { contextHref } from "./window/tab-location";

const SIZE = 20;
const CENTER = SIZE / 2;
const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function SessionContextRing({
  id,
  model,
  selectedSessionId,
}: {
  id: ChatId;
  model?: AIGatewayModel.Type;
  selectedSessionId: StoreId.Session;
}) {
  const [open, setOpen] = useState(false);
  const appWindow = useContext(WindowContext);
  const { data } = useQuery(
    rpcClient.workspace.session.live.contextTokens.experimental_liveOptions({
      input: {
        id,
        ...(model && { modelURI: model.uri }),
        sessionId: selectedSessionId,
      },
    }),
  );

  const tokens = data?.inputTokens ?? 0;
  // Where the agent makes room for the model the next message goes to
  // (`contextLimit`), so a full ring is the moment it does.
  const limit = data?.limit?.tokens;
  // A count another model made, as after a switch, is in that model's tokens.
  const countedBy =
    data?.modelId !== undefined &&
    model !== undefined &&
    data.modelId !== model.canonicalId
      ? modelDisplayName(data.modelId, data.modelName)
      : undefined;

  if (data === undefined || tokens === 0) {
    return null;
  }

  // With no limit there is nothing to fill toward, so the ring stays an
  // outline.
  const ratio = limit === undefined ? 0 : Math.min(tokens / limit, 1);
  const dashOffset = CIRCUMFERENCE * (1 - ratio);

  let strokeColor = "text-foreground/30";
  if (ratio >= NEARLY_FULL) {
    strokeColor = "text-destructive";
  } else if (ratio >= 0.7) {
    strokeColor = "text-foreground/70";
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      {/* The tooltip stays out of the way while the breakdown is open. */}
      <Tooltip {...(open && { open: false })}>
        <TooltipTrigger asChild>
          <PopoverTrigger
            aria-label="Context"
            className="flex size-7 items-center justify-center rounded-full data-[state=open]:bg-foreground/8"
          >
            <svg
              className={strokeColor}
              fill="none"
              height={SIZE}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              width={SIZE}
            >
              <circle
                className={limit === undefined ? "opacity-70" : "opacity-20"}
                cx={CENTER}
                cy={CENTER}
                r={RADIUS}
                stroke="currentColor"
                strokeWidth={2.5}
              />
              {limit !== undefined && (
                <circle
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  stroke="currentColor"
                  strokeDasharray={CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  strokeWidth={2.5}
                  style={{
                    transform: "rotate(-90deg)",
                    transformOrigin: "center",
                  }}
                />
              )}
            </svg>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent align="end" className="p-3 text-xs" side="top">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-6">
              <span className="opacity-80">Tokens used:</span>
              <span className="font-medium tabular-nums">
                {formatNumber(tokens)}
                {limit !== undefined && ` / ${formatNumber(limit)}`}
              </span>
            </div>
            {limit !== undefined && (
              <div className="flex items-baseline justify-between gap-6">
                <span className="opacity-80">Usage:</span>
                <span className="font-medium tabular-nums">
                  {percentOf(tokens / limit)}
                </span>
              </div>
            )}
            {countedBy && (
              <div className="max-w-52 opacity-60">Counted by {countedBy}</div>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
      {/* Mounted only while open, so the breakdown is read only then. */}
      <PopoverContent
        align="end"
        className="flex w-85 flex-col"
        maxHeight="32rem"
        side="top"
      >
        <SessionContextBreakdown
          counted={data}
          id={id}
          model={model}
          onShowDetails={() => {
            setOpen(false);
            appWindow?.openScreen(
              contextHref(id, {
                ...(model && { model: model.uri }),
                session: selectedSessionId,
              }),
            );
          }}
          selectedSessionId={selectedSessionId}
        />
      </PopoverContent>
    </Popover>
  );
}
