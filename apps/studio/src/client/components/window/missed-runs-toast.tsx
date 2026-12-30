import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { GlyphLead } from "@/client/components/toast-leads";
import { useNow } from "@/client/hooks/use-now";
import { missedAtWords } from "@/client/lib/schedule-times";
import { toast } from "@/client/lib/toast";
import { toastList } from "@/client/lib/toast-list";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent } from "react";

import { chatListOptions } from "./chat-list-query";
import { unfinishedRunsOptions } from "./unfinished-runs-query";

const TOAST_ID = "missed-runs";

const CLOCK_MS = 60_000;

/**
 * The one message a launch shows, in one window, about scheduled runs that
 * were missed while the app was closed. It stays until the person runs them
 * or closes it, which main keeps so the same runs are not offered again, and
 * goes by itself once none is left to run.
 */
export function MissedRunsToast() {
  const isSetupUp = useIsSetupUp();
  const { data: offer } = useQuery(
    rpcClient.missedRuns.live.offer.experimental_liveOptions({
      enabled: !isSetupUp,
    }),
  );
  const { data: missed } = useQuery({
    ...unfinishedRunsOptions(),
    enabled: Boolean(offer),
  });
  const { data: titles } = useQuery({
    ...chatListOptions(),
    enabled: Boolean(offer),
    select: (list) =>
      new Map(
        list.flatMap((chat) => (chat.archived ? [] : [[chat.id, chat.title]])),
      ),
  });
  const { mutate: answer } = useMutation(
    rpcClient.missedRuns.answer.mutationOptions(),
  );
  const { mutate: run } = useMutation(
    rpcClient.workspace.chats.runMissed.mutationOptions(),
  );
  const now = useNow(CLOCK_MS);
  const offered =
    offer && missed && titles
      ? missed.filter(
          ({ chatId, last, progress, reason }) =>
            reason === "appClosed" &&
            last > offer.after &&
            progress === undefined &&
            titles.has(chatId),
        )
      : [];
  const [only] = offered.length === 1 ? offered : [];
  const isOne = only !== undefined;
  const title =
    offered.length === 0
      ? undefined
      : only
        ? `${titles?.get(only.chatId) ?? ""} didn’t run`
        : `${offered.length.toString()} scheduled chats didn’t run`;
  const description = only
    ? `${APP_NAME} was closed ${missedAtWords(only.last, now)}.`
    : `${APP_NAME} was closed at their times.`;
  const runOffered = useEffectEvent(() => {
    answer({ answer: "run" });
    run({ ids: offered.map(({ chatId }) => chatId) });
  });
  useEffect(() => {
    if (title === undefined) {
      toastList.remove(TOAST_ID);
      return;
    }
    toast(title, {
      action: {
        label: isOne ? "Run Now" : "Run All",
        onClick: () => {
          runOffered();
        },
      },
      description,
      duration: Number.POSITIVE_INFINITY,
      id: TOAST_ID,
      lead: <GlyphLead icon={ClockIcon} />,
      onDismiss: () => {
        answer({ answer: "close" });
      },
    });
  }, [answer, description, isOne, title]);
  return null;
}
