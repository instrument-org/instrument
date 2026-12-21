import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { openLogin } from "@/client/atoms/login-modal";
import { Button } from "@/client/components/ui/button";
import { useOptionalPlanSignIns } from "@/client/components/window/plan-sign-in";
import { SignInWaitingLine } from "@/client/components/window/sign-in-button";
import {
  GROK_ACCOUNT_DISABLED,
  GrokPlanSignIn,
  useGrokPlan,
} from "@/client/components/window/x-app-accounts";
import { connectLine, GROK_CONNECT_COPY } from "@/client/lib/connect-copy";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type UnmadeVideoPart,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useEffect, useEffectEvent } from "react";

import { AIProviderIcon } from "../ai-provider-icon";
import { ToolCard } from "./tool-card";

/**
 * The card under a reply whose video nothing connected could make
 * (`videoCardOf`): a Grok sign-in, which the chat goes on from by itself, and
 * the way to any other provider that makes videos. It reads what is connected
 * live, so once something is it says what, wherever that was done.
 */
export function UnmadeVideoCard({
  chatId,
  part,
}: {
  chatId: ChatId;
  part: UnmadeVideoPart;
}) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const { data: videoModels } = useQuery(
    rpcClient.gateway.videoModels.live.list.experimental_liveOptions(),
  );
  const signIns = useOptionalPlanSignIns();
  const { disabled } = useGrokPlan();
  // The card says how the sign-in went, so no toast does.
  const noteShown = useEffectEvent(() => signIns?.noteShown("grok"));
  useEffect(() => noteShown(), []);

  if (videoModels === undefined) {
    return null;
  }
  const [connected] = videoModels.connections;
  if (connected) {
    const name =
      providerMetadataMap.get(connected.type)?.name ?? connected.displayName;
    return (
      <CardRow
        icon={<CheckIcon className="size-4 text-brand-600" weight="bold" />}
        title={name ? `${name} is connected` : "Connected"}
      />
    );
  }
  const signIn = signIns?.grok;
  const isBusy = signIn !== undefined && signIn.phase !== "idle";
  const answer =
    signIn?.outcome === undefined
      ? undefined
      : connectLine(signIn.outcome, "grok");
  return (
    <CardRow
      end={
        <>
          {!isBusy && (
            <Button
              onClick={() => {
                openLogin({ makes: "video" });
              }}
              size="sm"
              variant="ghost-muted"
            >
              Add a provider
            </Button>
          )}
          <GrokPlanSignIn
            forVideo={{ chatId, sessionId: part.metadata.sessionId }}
          />
        </>
      }
      icon={<AIProviderIcon className="size-5" type="grok-account" />}
      line={
        isBusy ? (
          <SignInWaitingLine where={signIn.waitingIn ?? "app"} />
        ) : disabled !== undefined ? (
          GROK_ACCOUNT_DISABLED
        ) : (
          (answer ?? GROK_CONNECT_COPY.caption)
        )
      }
      title="Grok"
    />
  );
}

function CardRow({
  end,
  icon,
  line,
  title,
}: {
  end?: React.ReactNode;
  icon: React.ReactNode;
  line?: React.ReactNode;
  title: string;
}) {
  return (
    <ToolCard className="max-w-130 px-4 shadow-xs">
      <div className="flex min-h-13 items-center gap-3 py-2.5 @max-md/transcript:flex-wrap">
        <span className="flex size-5 shrink-0 items-center justify-center">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          {line !== undefined && (
            <p className="text-xs text-pretty text-muted-foreground">{line}</p>
          )}
        </div>
        {end && (
          <div className="flex shrink-0 items-center gap-1.5 @max-md/transcript:ml-auto">
            {end}
          </div>
        )}
      </div>
    </ToolCard>
  );
}
