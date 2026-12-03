import { ProjectsPage } from "@/client/components/window/projects-page";
import { createFileRoute } from "@tanstack/react-router";

/** Every project, as a tab of its own, opened from the sidebar's Projects heading. */
export const Route = createFileRoute("/_app/projects")({
  component: ProjectsPage,
  head: () => ({
    meta: [{ title: "Projects" }],
  }),
});
