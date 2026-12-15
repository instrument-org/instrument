import { ViewerPage } from "@/client/components/window/viewer-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/viewers/$id")({
  component: ViewerRoute,
});

function ViewerRoute() {
  const { id } = Route.useParams();
  return <ViewerPage id={id} key={id} />;
}
