import {
  ChatBox,
  ChatBoxLine,
  ChatBoxLineWithActions,
} from "@/client/components/chat-box";
import { useMemoryCleanUp } from "@/client/components/settings/use-memory-clean-up";
import { Button } from "@/client/components/ui/button";
import { keptAtom } from "@/client/lib/kept-state";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { updateMemoriesChatAmong } from "@instrument-org/workspace/client";
import { BroomIcon } from "@phosphor-icons/react/Broom";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { type ReactNode, useState } from "react";
import { z } from "zod";

import { chatListOptions } from "./chat-list-query";
import { type NoticeRests, restNotices } from "./new-tab-notice-rests";

const RestsSchema = z.record(
  z.string(),
  z.object({ closes: z.number(), hiddenUntil: z.number() }),
);

/**
 * Kept on this computer rather than as a synced dismissal, since the disk a
 * notice is about is this computer's.
 */
const restsAtom = keptAtom<NoticeRests>(
  "view",
  "new-tab-notice-rests.v1",
  {},
  (value, initial) => {
    const parsed = RestsSchema.safeParse(value);
    return parsed.success ? parsed.data : initial;
  },
);

/** Something that has built up, with the request that deals with it. */
export interface NewTabNotice {
  body: string;
  close: () => void;
  icon: ReactNode;
  label: string;
  /** Puts the notice away as its request is written in the box. */
  press: () => void;
  prompt: string;
  title: string;
}

/** The disk's notice about it filling up, which closing or pressing any disk notice puts away too. */
const DISK_FILLING = "disk-filling";
const MEMORIES = "memories";

/**
 * The one notice to show over a new tab's box, if any: a disk running out of
 * room (`newTabDiskNotice`), and otherwise memories to clean up. Those wait
 * for the weekly Update memories chat, which merges a few itself, to be off,
 * unless there are more than a new chat is told in full.
 */
export function useNewTabNotice({
  enabled,
}: {
  enabled: boolean;
}): NewTabNotice | undefined {
  const [openedAt] = useState(() => Date.now());
  // One dealt with here is not followed by the next in the same tab.
  const [isDealtWith, setDealtWith] = useState(false);
  const [rests, setRests] = useAtom(restsAtom);
  const disk = useQuery({
    ...rpcClient.notices.live.newTabDisk.experimental_liveOptions(),
    enabled,
  }).data;
  const memory = useQuery({
    ...rpcClient.workspace.memory.live.list.experimental_liveOptions(),
    enabled,
  }).data;
  const isUpdatedWeekly = useQuery({
    ...chatListOptions(),
    enabled,
    select: (chats) => {
      const id = updateMemoriesChatAmong(chats.map((chat) => chat.id));
      const weekly = chats.find((chat) => chat.id === id);
      return (
        weekly?.schedule !== undefined &&
        !weekly.archived &&
        !weekly.schedule.paused
      );
    },
  }).data;
  const cleanUp = useMemoryCleanUp({
    memories: memory?.memories ?? [],
    since: memory?.cleanUpSince ?? 0,
  });
  const isResting = (id: string) => openedAt < (rests[id]?.hiddenUntil ?? 0);
  const rest = (ids: string[], isClosed: boolean) => {
    setDealtWith(true);
    setRests((was) => restNotices(was, ids, { isClosed, now: Date.now() }));
  };
  // The disk's answer comes first, so the memories' never shows for a moment
  // in its place.
  if (!enabled || isDealtWith || disk === undefined) {
    return undefined;
  }
  if (disk !== null && !isResting(disk.id)) {
    const ids = [...new Set([disk.id, DISK_FILLING])];
    return {
      body: disk.body,
      close: () => {
        rest(ids, true);
        if (disk.isInHelp) {
          rpcClient.notices.dismiss
            .call({ id: disk.id })
            .catch((error: unknown) =>
              toast.error("Couldn’t dismiss it", { cause: error }),
            );
        }
      },
      icon: <WarningIcon className="text-warning-700 dark:text-warning-300" />,
      label: "Free up space",
      press: () => {
        rest(ids, false);
      },
      prompt: disk.prompt,
      title: disk.title,
    };
  }
  if (
    cleanUp &&
    (cleanUp.isPastFull || isUpdatedWeekly === false) &&
    !isResting(MEMORIES)
  ) {
    return {
      body: cleanUp.body,
      close: () => {
        rest([MEMORIES], true);
        cleanUp.dismiss();
      },
      icon: <BroomIcon />,
      label: cleanUp.label,
      press: () => {
        setDealtWith(true);
        cleanUp.noteStarted();
      },
      prompt: cleanUp.prompt,
      title: cleanUp.title,
    };
  }
  return undefined;
}

/**
 * A notice's row over a new tab's box: its button writes its request in the
 * box, to read and send, and × puts it away for a while.
 */
export function NewTabNoticeRow({
  notice,
  onAsk,
}: {
  notice: NewTabNotice;
  onAsk: (prompt: string) => void;
}) {
  return (
    <ChatBox aria-label={notice.title} isWide role="group">
      <ChatBoxLineWithActions
        actions={
          <>
            <Button
              onClick={() => {
                notice.press();
                onAsk(notice.prompt);
              }}
              size="compact"
              variant="secondary"
            >
              {notice.label}
            </Button>
            <button
              aria-label="Dismiss"
              className="-mr-1.5 grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
              onClick={notice.close}
              type="button"
            >
              <XIcon className="size-3.5" />
            </button>
          </>
        }
        icon={notice.icon}
        title={notice.title}
      >
        <ChatBoxLine>{notice.body}</ChatBoxLine>
      </ChatBoxLineWithActions>
    </ChatBox>
  );
}
