import { ProjectsPage } from "@/client/components/window/projects-page";
import { useAddressSearch } from "@/client/hooks/use-address-search";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

/**
 * Every project, as a tab of its own, opened from the sidebar's Projects
 * heading. The search is in its address; each change replaces the address
 * rather than adding a step to go back through.
 */
export const Route = createFileRoute("/_app/projects")({
  component: ProjectsRoute,
  head: () => ({
    meta: [{ title: "Projects" }],
  }),
  validateSearch: z.object({
    /** Words every project shown has in its name. */
    q: z.string().optional().catch(undefined),
  }),
});

function ProjectsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [q, setQ] = useAddressSearch(search.q ?? "", (next) => {
    void navigate({ replace: true, search: next ? { q: next } : {} });
  });
  return <ProjectsPage onSearch={setQ} q={q} />;
}
