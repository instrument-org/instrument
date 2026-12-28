import { rpcClient } from "@/client/rpc/client";
import { type AIGatewayModel } from "@instrument-org/ai-gateway/client";
import { type StoreId, type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";

import { SessionContextBreakdown } from "./session-context-breakdown";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./ui/hover-card";
import { WindowContext } from "./window/context";
import { contextHref } from "./window/tab-location";

const SIZE = 16;
const CENTER = SIZE / 2;
const RADIUS = 6.25;
const STROKE = 1.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
// The shortest arc, so a new chat's is a line and not a dot, and the gap left
// until the ring is full, so its two ends never touch.
const SHORTEST_ARC = 4;
const SMALLEST_GAP = 3.5;

/**
 * The dash that shows `ratio` of the ring. The arc grows evenly between its
 * shortest and all but the gap, and closes only at the limit. The round caps
 * add half a stroke at each end, so the dash is a stroke shorter than the arc.
 */
function arcDash(ratio: number) {
  if (ratio >= 1) {
    return undefined;
  }
  const longest = CIRCUMFERENCE - SMALLEST_GAP;
  const arc = SHORTEST_ARC + (longest - SHORTEST_ARC) * ratio;
  return `${arc - STROKE} ${CIRCUMFERENCE}`;
}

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
            className="text-muted-foreground"
            fill="none"
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            width={SIZE}
          >
            {/* With no limit there is nothing to fill toward, so the ring
              is its empty track alone. */}
            <circle
              className="opacity-25"
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              stroke="currentColor"
              strokeWidth={STROKE}
            />
            {limit !== undefined && (
              <circle
                cx={CENTER}
                cy={CENTER}
                r={RADIUS}
                stroke="currentColor"
                strokeDasharray={arcDash(ratio)}
                strokeDashoffset={-STROKE / 2}
                strokeLinecap="round"
                strokeWidth={STROKE}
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
