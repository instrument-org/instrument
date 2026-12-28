import { LOADER_DELAY_MS } from "@/client/components/ui/delayed";
import { Spinner } from "@/client/components/ui/spinner";
import { createContext, type ReactNode, useContext, useState } from "react";

/** When the chat around it began to open, by `performance.now()`. */
const ChatOpenedAtContext = createContext<number | undefined>(undefined);

/** Around one chat's screen, whose reads show one ring between them (`ChatLoading`). */
export function ChatOpening({ children }: { children: ReactNode }) {
  const [openedAt] = useState(() => performance.now());
  return <ChatOpenedAtContext value={openedAt}>{children}</ChatOpenedAtContext>;
}

/**
 * The ring at the head of a chat's transcript while the chat is read. Each
 * read a chat opens with draws its own, in the same place, and each counts
 * its wait from when the chat began to open, so one read following another
 * looks like one ring that never leaves.
 */
export function ChatLoading() {
  const openedAt = useContext(ChatOpenedAtContext);
  const [delay] = useState(() =>
    openedAt === undefined
      ? LOADER_DELAY_MS
      : Math.max(0, LOADER_DELAY_MS - (performance.now() - openedAt)),
  );
  return (
    <div className="flex justify-center py-4">
      <Spinner className="size-4 text-muted-foreground" delay={delay} />
    </div>
  );
}

/** `ChatLoading` where no transcript is drawn yet, inset as one is. */
export function ChatLoadingScreen() {
  return (
    <div className="h-full p-4">
      <ChatLoading />
    </div>
  );
}
