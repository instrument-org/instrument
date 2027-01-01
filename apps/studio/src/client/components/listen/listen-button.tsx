import {
  listening,
  listeningAtom,
  listenTo,
} from "@/client/components/listen/player";
import { type ChatId } from "@instrument-org/workspace/client";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { useMemo, useRef } from "react";

import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "../../lib/styles";
import { cn } from "../../lib/utils";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { type PieceFinder, useOfferListenFromHere } from "./listen-from-here";
import { useListenChoices } from "./use-listen-choices";

/** How a reply stands with this window's reading of it, where it is the one read. */
export function useReadingOf(replyId: string | undefined) {
  return useAtomValue(
    useMemo(
      () =>
        selectAtom(listeningAtom, (now) =>
          now === undefined || now.replyId !== replyId
            ? undefined
            : now.download
              ? "downloading"
              : now.isPlaying
                ? "playing"
                : "paused",
        ),
      [replyId],
    ),
  );
}

/** What a press does, by how the reply stands. */
const LISTEN_LABELS = {
  downloading: "Cancel",
  paused: "Listen",
  playing: "Pause",
} as const;

/** The footer's Listen button, which is Pause while its reply plays. */
export function ListenButton({
  chatId,
  replyId,
  text,
}: {
  chatId: ChatId;
  /** The reply's last message, which the reading is known by. */
  replyId: string;
  /** The reply as it was written. */
  text: string;
}) {
  const choices = useListenChoices();
  const reading = useReadingOf(replyId);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const start = (from?: PieceFinder) => {
    void listenTo({ chatId, from, replyId, text, ...choices });
  };
  useOfferListenFromHere(buttonRef, start);
  const label = LISTEN_LABELS[reading ?? "paused"];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          className={cn(
            SHARED.messageFooterButton,
            reading && "text-foreground",
          )}
          onClick={() => {
            if (reading === "downloading") {
              listening.stop();
            } else if (reading) {
              listening.toggle();
            } else {
              start();
            }
          }}
          ref={buttonRef}
          type="button"
        >
          {reading === "downloading" ? (
            <Spinner className="size-3.5" delay={0} thickness={1.5} />
          ) : reading === "playing" ? (
            <PauseIcon size={MESSAGE_FOOTER_ICON_SIZE} weight="fill" />
          ) : (
            <SpeakerHighIcon size={MESSAGE_FOOTER_ICON_SIZE} />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
