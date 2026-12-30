import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { Spinner } from "@/client/components/ui/spinner";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { chatHref } from "@/shared/window/window-href";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { unique } from "radashi";
import { type ComponentProps, useState } from "react";

import { FadeTitle } from "./fade-title";

type Work =
  RPCOutput["workspace"]["devices"]["workHere"] extends AsyncIterable<
    (infer Each)[]
  >
    ? Each
    : never;

/** How many have a row each before they fold into one. */
const MOST_ROWS = 2;

// British English lists have no comma before the last "and", as our copy does.
const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/**
 * What this computer runs for the person's other devices, tasks and messages
 * sent here, over the sidebar's foot while it runs or waits on the person: a
 * row each, opening its chat, or past `MOST_ROWS` one row that unfolds to them.
 */
export function WorkForElsewhereCard() {
  const { data: work = [] } = useQuery(
    rpcClient.workspace.devices.workHere.experimental_liveOptions(),
  );
  const isReduced = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false}>
      {work.length > 0 && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="group/work shrink-0 overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          transition={{ duration: isReduced ? 0 : 0.2 }}
        >
          {/* What plays has a card of its own under this one, with room over it. */}
          <div className="py-2 pr-1 pl-2 group-has-[+[data-now-playing]]/work:pb-0.5">
            <div
              aria-label="Sent from other devices"
              className="rounded-lg bg-card shadow-xs ring-1 ring-black/[0.04]"
              role="group"
            >
              <div className="flex max-h-60 flex-col overflow-y-auto scroll-fade-y">
                <WorkRows work={work} />
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function WorkRows({ work }: { work: Work[] }) {
  const [isUnfolded, setIsUnfolded] = useState(false);
  const isFolding = work.length > MOST_ROWS;
  return (
    <>
      {isFolding && (
        <Row
          aria-expanded={isUnfolded}
          isWaiting={work.some((each) => each.waitingFor !== undefined)}
          line={`Sent from ${LIST.format(unique(work.map((each) => each.from)))}`}
          onClick={() => {
            setIsUnfolded(!isUnfolded);
          }}
          title={countTitle(work)}
        >
          <CaretDownIcon
            className={cn(
              "size-3 shrink-0 text-muted-foreground",
              !isUnfolded && "-rotate-90",
            )}
          />
        </Row>
      )}
      {(!isFolding || isUnfolded) &&
        work.map((each) => <WorkRow key={each.sessionId} work={each} />)}
    </>
  );
}

/** "3 tasks", or "1 chat and 2 tasks" where messages were sent too. */
function countTitle(work: Work[]) {
  const tasks = work.filter(({ kind }) => kind === "task").length;
  const chats = work.length - tasks;
  return LIST.format([
    ...(chats > 0 ? [`${chats} ${chats === 1 ? "chat" : "chats"}`] : []),
    ...(tasks > 0 ? [`${tasks} ${tasks === 1 ? "task" : "tasks"}`] : []),
  ]);
}

function WorkRow({ work }: { work: Work }) {
  const title = work.title ?? "New chat";
  const link = useScreenLink(chatHref(work.chatId), { title });
  return (
    <Row
      {...link}
      isWaiting={work.waitingFor !== undefined}
      line={
        work.waitingFor ??
        `${work.kind === "task" ? "Task sent" : "Sent"} from ${work.from}`
      }
      title={title}
    />
  );
}

function Row({
  children,
  isWaiting,
  line,
  title,
  ...button
}: Omit<ComponentProps<"button">, "title"> & {
  isWaiting: boolean;
  line: string;
  title: string;
}) {
  return (
    <button
      className="flex w-full shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.04] focus-visible:-outline-offset-2"
      type="button"
      {...button}
    >
      <span className="flex h-10 w-4 shrink-0 justify-center pt-[3px] text-foreground/65">
        {isWaiting ? (
          <ChatAskIcon className="size-3.5 text-warning-500" />
        ) : (
          <Spinner className="size-3.5" delay={0} thickness={1.5} />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <FadeTitle className="min-w-0 text-[13px] leading-5 font-medium text-foreground/85">
          {title}
        </FadeTitle>
        <FadeTitle
          className={cn(
            "min-w-0 text-[12px] leading-5",
            isWaiting ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {line}
        </FadeTitle>
      </span>
      {children}
    </button>
  );
}
