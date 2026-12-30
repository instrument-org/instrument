import { ScheduledPage } from "@/client/components/window/scheduled-page";
import { createFileRoute } from "@tanstack/react-router";

/** Every scheduled chat, as a tab of its own. */
export const Route = createFileRoute("/_app/scheduled")({
  component: ScheduledPage,
  head: () => ({
    meta: [{ title: "Scheduled chats" }],
  }),
});
