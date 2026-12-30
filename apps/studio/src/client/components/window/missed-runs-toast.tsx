import { openBuiltInPage } from "@/client/atoms/page-requests";
import { SCREENS } from "@/shared/instrument-screens";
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
import { useEffect } from "react";

import { chatListOptions } from "./chat-list-query";
import { unfinishedRunsOptions } from "./unfinished-runs-query";

const TOAST_ID = "missed-runs";

const CLOCK_MS = 60_000;

/**
 * The one message a launch shows, in one window, about scheduled runs that
 * were missed or cut off while the app was closed. With one chat waiting it
 * runs it; with several, whatever kept each from finishing, it opens the
 * Scheduled chats page to choose. A run cut off has its own notification, so
 * one alone has no message. It stays until the person answers or closes it,
 * which main keeps so the same runs are not offered again, and goes by itself
 * once none is left.
 */
export function MissedRunsToast() {
  const isSetupUp = useIsSetupUp();
  const { data: offer } = useQuery(
    rpcClient.missedRuns.live.offer.experimental_liveOptions({
      enabled: !isSetupUp,
    }),
  );
  const { data: unfinished } = useQuery({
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
  const waiting =
    unfinished && titles
      ? unfinished.filter(
          ({ chatId, progress }) =>
            progress === undefined && titles.has(chatId),
        )
      : [];
  const [only] = waiting.length === 1 ? waiting : [];
  const isNews =
    offer &&
    waiting.some(
      ({ last, reason }) =>
        last > offer.after &&
        (reason === "appClosed" || (reason === "cutOff" && !only)),
    );
  const title = isNews
    ? only
      ? `${titles?.get(only.chatId) ?? ""} didn’t run`
      : `${waiting.length.toString()} scheduled chats didn’t finish`
    : undefined;
  const description = only
    ? `${APP_NAME} was closed ${missedAtWords(only.last, now)}.`
    : "Choose which ones to run now.";
  const onlyId = only?.chatId;
  useEffect(() => {
    if (title === undefined) {
      toastList.remove(TOAST_ID);
      return;
    }
    toast(title, {
      action: onlyId
        ? {
            label: "Run Now",
            onClick: () => {
              answer({ answer: "run" });
              run({ ids: [onlyId] });
            },
          }
        : {
            label: "Review",
            onClick: () => {
              answer({ answer: "close" });
              openBuiltInPage(SCREENS.scheduled.href);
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
  }, [answer, description, onlyId, run, title]);
  return null;
}
