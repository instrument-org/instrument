import { AppFront } from "@/client/components/window/app-front";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

export const Route = createFileRoute("/_app/apps/$slug")({
  component: AppRoute,
});

function AppRoute() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  const router = useRouter();
  // Beside a chat an app's front goes back to the apps it was picked from,
  // and says nothing of itself.
  const groupTab = useGroupTab();
  // The route keeps its component across slugs; a fresh front per app keeps
  // one app's box and open dialogs off another's page.
  return (
    <AppFront
      key={slug}
      onToApps={() => {
        if (groupTab && router.history.canGoBack()) {
          router.history.back();
        } else {
          void navigate({ to: "/apps" });
        }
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
