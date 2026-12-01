import { AppsHome } from "@/client/components/window/apps-home";
import { appsPartOf } from "@/client/components/window/apps-parts";
import { useGroupTab } from "@/client/components/window/group-tab";
import { useTabSurface } from "@/client/components/window/tab-surface";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";

/**
 * The Apps place's new tab: the apps this workspace reaches, what is ready
 * to set up, and the directory as a card per category. A category, the list
 * of everything ready to set up and the person's own apps are each a page of
 * their own under it, named in the address. Pressing an app opens its
 * website, or its own front where it has none. Nothing here is written by the agent, so the place is already yours
 * the first time you open it.
 */
export const Route = createFileRoute("/_app/apps/")({
  component: AppsRoute,
  validateSearch: z.object({
    /** The part of the page shown; its first page without it. */
    show: z.string().optional().catch(undefined),
  }),
});

function AppsRoute() {
  const groupTab = useGroupTab();
  useTabSurface("view", groupTab ? null : { screen: "apps" });
  const navigate = useNavigate();
  const part = appsPartOf(Route.useSearch().show);
  return (
    <AppsHome
      // A part is a page of its own: it comes up at its top with an empty
      // search, wherever the page it was opened from had got to.
      key={part ?? "apps"}
      onOpenApp={(slug) => {
        void navigate({ params: { slug }, to: "/apps/$slug" });
      }}
      onOpenPart={(show) => {
        void navigate({ search: { show }, to: "/apps" });
      }}
      part={part}
    />
  );
}
