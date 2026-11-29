import { HelpPage } from "@/client/components/help/help-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/help/")({
  component: HelpPage,
  head: () => ({
    meta: [{ title: "Help" }],
  }),
});
