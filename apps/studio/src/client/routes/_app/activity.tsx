import { ActivityPage } from "@/client/components/activity/activity-page";
import { useAddressSearch } from "@/client/hooks/use-address-search";
import { SHOWS } from "@/shared/history-show";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

/**
 * History: what the person did in the app and the AI its chats used, as a
 * tab of its own. Its filter and search are in its address, so a link can
 * open it filtered, as the browser's History does at its websites. Each
 * change replaces the address rather than adding a step to go back through.
 */
export const Route = createFileRoute("/_app/activity")({
  component: ActivityRoute,
  head: () => ({
    meta: [{ title: "History" }],
  }),
  validateSearch: z.object({
    /** Words every row shown has in it. */
    q: z.string().optional().catch(undefined),
    /** The one kind of row shown; all of them without it. */
    show: z.enum(SHOWS).optional().catch(undefined),
  }),
});

function ActivityRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const narrow = (next: Partial<typeof search>) => {
    void navigate({
      replace: true,
      search: (current) => {
        const merged = { ...current, ...next };
        return {
          ...(merged.q ? { q: merged.q } : {}),
          ...(merged.show ? { show: merged.show } : {}),
        };
      },
    });
  };
  const [q, setQ] = useAddressSearch(search.q ?? "", (words) => {
    narrow({ q: words });
  });
  return (
    <ActivityPage
      onSearch={(next) => {
        if (next.q !== undefined) {
          setQ(next.q);
        }
        if ("show" in next) {
          narrow({ show: next.show });
        }
      }}
      q={q}
      show={search.show}
    />
  );
}
