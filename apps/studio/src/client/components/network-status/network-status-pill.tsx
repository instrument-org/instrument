import { Badge } from "@/client/components/ui/badge";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/client/components/ui/hover-card";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { useDictatesHere } from "@/client/hooks/use-dictates-here";
import { useNetworkStatus } from "@/client/hooks/use-network-status";
import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import { type NetworkStatus } from "@/shared/network-status";
import { CloudSlashIcon } from "@phosphor-icons/react/CloudSlash";
import { CopyCheckIcon } from "@/client/components/icons/two-state-icons";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { useState } from "react";

const START_COMMAND = "pnpm --filter @instrument/api dev";

const PILL_CLASS =
  "h-6 cursor-default gap-1.5 border-transparent bg-warning-500/10 px-2.5 text-xs text-warning-700 ring-1 ring-warning-500/25 ring-inset dark:text-warning-300 [&>svg]:size-3.5";

// The icon alone, as tall as the update pill in the sidebar's foot, so it
// takes the same few pixels from Search in the top row whatever it says.
const SLIM_PILL_CLASS =
  "size-5 shrink-0 cursor-default justify-center rounded-full border-transparent bg-warning-500/10 p-0 text-warning-700 ring-1 ring-warning-500/25 ring-inset dark:text-warning-300 [&>svg]:size-3";

type Shown = Exclude<NetworkStatus, "online">;

function StatusIcon({ status }: { status: Shown }) {
  return status === "offline" ? (
    <WifiSlashIcon weight="bold" />
  ) : (
    <CloudSlashIcon weight="bold" />
  );
}

/**
 * What setup's pill says. Offline only says so, since a local model
 * (Ollama, LM Studio) takes setup through to the app with no network.
 */
const SETUP_LABELS: Record<Shown, string> = {
  offline: "You’re offline",
  "instrument-unreachable": "Can’t reach Instrument",
};

/**
 * Setup's word that the computer is offline or Instrument's servers don't
 * answer, for its top-right corner, opening the app's card. Absent while
 * online; it says nothing about where it sits, so the screen that mounts it
 * places it.
 */
export function SetupNetworkStatusPill() {
  return <NetworkStatusIndicator labels={SETUP_LABELS} />;
}

/**
 * The app's word when the computer is offline or Instrument's servers don't
 * answer, opening a card that says what stops working: a pill, just its icon
 * in the sidebar's top row (`isSlim`). Goes away by itself. In developer
 * mode the unreachable card also names the API server it expected, and in a
 * development build the command that starts it.
 */
export function NetworkStatusIndicator({
  isSlim = false,
  labels = {
    "instrument-unreachable": "Can’t reach Instrument",
    offline: "Offline",
  },
}: {
  /** Just the icon, for the sidebar's top row beside search. */
  isSlim?: boolean;
  /** What the pill says for each status. */
  labels?: Record<Shown, string>;
}) {
  const data = useNetworkStatus();
  const dictatesHere = useDictatesHere();
  const isDeveloperMode = useDeveloperMode();
  const [open, setOpen] = useState(false);

  if (!data || data.status === "online") {
    return null;
  }
  const { platformApiBaseUrl, status } = data;

  return (
    <HoverCard
      closeDelay={150}
      onOpenChange={setOpen}
      open={open}
      openDelay={150}
    >
      <HoverCardTrigger asChild>
        <Badge asChild className={isSlim ? SLIM_PILL_CLASS : PILL_CLASS}>
          {/* A button rather than a span: the bar is a drag region, and only
            buttons are carved out of it to take the pointer. */}
          <button onClick={() => setOpen(true)} type="button">
            <StatusIcon status={status} />
            <span className={isSlim ? "sr-only" : "min-w-0 truncate"}>
              {labels[status]}
            </span>
          </button>
        </Badge>
      </HoverCardTrigger>
      <HoverCardContent
        align={isSlim ? "start" : "end"}
        className="w-80 p-4 select-text"
        side="bottom"
      >
        {status === "offline" ? (
          <>
            <p className="text-sm font-semibold text-foreground">
              You’re offline
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Instrument can’t reach AI providers until your computer is back
              online. Your local files and folders still work.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-foreground">
              Can’t reach Instrument
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Instrument’s AI models,{" "}
              {dictatesHere
                ? "web search and image generation"
                : "web search, dictation and image generation"}{" "}
              aren’t available right now.
            </p>
            {isDeveloperMode && (
              <div className="mt-3 border-t pt-3 text-xs text-muted-foreground">
                <p>
                  Expected the API server at{" "}
                  <span className="font-mono">{platformApiBaseUrl}</span>.
                </p>
                {import.meta.env.DEV && (
                  <>
                    <p className="mt-1">Start it from the internal repo:</p>
                    <CopyCommand command={START_COMMAND} />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

function CopyCommand({ command }: { command: string }) {
  const { active: copied, trigger } = useTimedFlag();

  return (
    <button
      aria-label={`Copy ${command}`}
      className="group mt-2 flex w-full cursor-default items-center gap-2 rounded-md border bg-muted/50 py-1.5 pr-1.5 pl-2.5 text-left hover:bg-muted"
      onClick={() => {
        void navigator.clipboard.writeText(command).then(trigger);
      }}
      type="button"
    >
      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
        {command}
      </code>
      <span className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[10px] text-muted-foreground group-hover:text-foreground">
        <CopyCheckIcon className="size-3" isCopied={copied} />
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}
