import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxLine,
} from "@/client/components/chat-box";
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

/**
 * The card under a reply whose video nothing connected could make
 * (`videoCardOf`): a Grok sign-in, which the chat goes on from by itself. The
 * reply above it links to adding another provider. It reads what is connected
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
    rpcClient.workspace.videoModels.live.list.experimental_liveOptions(),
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
        icon={<CheckIcon className="size-4.5 text-brand-600" />}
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
      button={
        <GrokPlanSignIn
          forVideo={{ chatId, sessionId: part.metadata.sessionId }}
          size="compact"
          variant="brand"
        />
      }
      icon={<AIProviderIcon className="size-4.5" type="grok-account" />}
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
  button,
  icon,
  line,
  title,
}: {
  button?: React.ReactNode;
  icon: React.ReactNode;
  line?: React.ReactNode;
  title: string;
}) {
  return (
    <ChatBox>
      <ChatBoxHead icon={icon} title={title}>
        {line !== undefined && <ChatBoxLine>{line}</ChatBoxLine>}
      </ChatBoxHead>
      {button && <ChatBoxActions>{button}</ChatBoxActions>}
    </ChatBox>
  );
}
