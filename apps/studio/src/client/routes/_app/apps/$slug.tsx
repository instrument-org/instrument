import { AppFront } from "@/client/components/window/app-front";
import { useGroupTab } from "@/client/components/window/group-tab";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/apps/$slug")({
  component: AppRoute,
});

function AppRoute() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  // Beside a chat an app's front says nothing of itself.
  const groupTab = useGroupTab();
  // The route keeps its component across slugs; a fresh front per app keeps
  // one app's box and open dialogs off another's page.
  return (
    <AppFront
      key={slug}
      // In place of the page, so Back never returns to an app that is gone,
      // and the Apps page whatever the tab showed before it.
      onToApps={() => {
        void navigate({ replace: true, to: "/apps" });
      }}
      onToAccount={(account) => {
        void navigate({
          params: { slug: account },
          replace: true,
          to: "/apps/$slug",
        });
      }}
      reportsScreen={groupTab === null}
      slug={slug}
    />
  );
}
