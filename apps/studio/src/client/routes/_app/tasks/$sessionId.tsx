import { TaskScreen } from "@/client/components/window/chat-tasks-view";
import { chatOfTaskAddress } from "@/client/components/window/tab-location";
import { StoreId } from "@instrument-org/workspace/client";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

/**
 * One task's page, as a tab in its chat's group: how the person looks over
 * the conversation's shoulder. A task is a session in its chat's store, so
 * the address names both.
 */
export const Route = createFileRoute("/_app/tasks/$sessionId")({
  // An id that is no session's is an address no screen answers, as the
  // window reads it (`matchScreen`).
  beforeLoad: ({ params }) => {
    if (!StoreId.SessionSchema.safeParse(params.sessionId).success) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router signals not found by throwing notFound()
      throw notFound();
    }
  },
  component: TaskRoute,
  validateSearch: z.object({
    /** The chat the task was started in. */
    chat: z.string().optional(),
  }),
});

function TaskRoute() {
  const params = Route.useParams();
  const chat = chatOfTaskAddress(Route.useSearch().chat);
  const sessionId = StoreId.SessionSchema.safeParse(params.sessionId);
  if (!sessionId.success || chat === undefined) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        No task at that address.
      </p>
    );
  }
  return <TaskScreen chat={chat} sessionId={sessionId.data} />;
}
