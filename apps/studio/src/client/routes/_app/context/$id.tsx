import { ContextPage } from "@/client/components/context-page";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

/**
 * A chat's Context page (Labs), as a tab in its group: what the session's
 * next request is made of, for the model the next message goes to.
 */
export const Route = createFileRoute("/_app/context/$id")({
  // An id that is no chat's is an address no screen answers, as the window
  // reads it (`matchScreen`).
  beforeLoad: ({ params }) => {
    if (!ChatIdSchema.safeParse(params.id).success) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router signals not found by throwing notFound()
      throw notFound();
    }
  },
  component: ContextRoute,
  head: () => ({
    meta: [{ title: "Context" }],
  }),
  validateSearch: z.object({
    /** The model the next message goes to, whose limit the page reads; the one that answered last without it. */
    model: z.string().optional(),
    /** The session whose request it shows. */
    session: z.string().optional(),
  }),
});

function ContextRoute() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const id = ChatIdSchema.safeParse(params.id);
  const sessionId = StoreId.SessionSchema.safeParse(search.session);
  const modelURI = AIGatewayModelURI.Schema.safeParse(search.model);
  if (!id.success || !sessionId.success) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        No chat at that address.
      </p>
    );
  }
  return (
    <ContextPage
      id={id.data}
      {...(modelURI.success && { modelURI: modelURI.data })}
      sessionId={sessionId.data}
    />
  );
}
