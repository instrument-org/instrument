import { rpcClient } from "@/client/rpc/client";
import { type AIGatewayModel } from "@instrument-org/ai-gateway/client";
import { type StoreId, type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";

import {
  NEARLY_FULL,
  SessionContextBreakdown,
} from "./session-context-breakdown";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./ui/hover-card";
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

  if (data === undefined || tokens === 0) {
    return null;
  }

  const ratio = limit === undefined ? 0 : Math.min(tokens / limit, 1);
  const dashOffset = CIRCUMFERENCE * (1 - ratio);

  let strokeColor = "text-foreground/30";
  if (ratio >= NEARLY_FULL) {
    strokeColor = "text-destructive";
  } else if (ratio >= 0.7) {
    strokeColor = "text-foreground/70";
  }

  return (
    <HoverCard
      closeDelay={150}
      onOpenChange={setOpen}
      open={open}
      openDelay={150}
    >
      <HoverCardTrigger asChild>
        <button
          aria-label="Context"
          className="flex size-7 items-center justify-center rounded-full data-[state=open]:bg-foreground/8"
          onClick={() => setOpen(true)}
          type="button"
        >
          <svg
            className={strokeColor}
            fill="none"
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            width={SIZE}
          >
            {/* With no limit there is nothing to fill toward, so the ring
              is its empty track alone. */}
            <circle
              className="opacity-20"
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
        </button>
      </HoverCardTrigger>
      {/* Mounted only while open, so the breakdown is read only then. */}
      <HoverCardContent
        align="end"
        className="flex w-85 flex-col overflow-hidden"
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
      </HoverCardContent>
    </HoverCard>
  );
}
