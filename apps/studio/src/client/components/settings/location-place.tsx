import { Button } from "@/client/components/ui/button";
import { rpcClient } from "@/client/rpc/client";
import { placeLine } from "@instrument-org/workspace/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/**
 * Where the agent would be told the person is: the place the last lookup
 * found, while it stands. Opening Settings never looks anything up; Check
 * does, once clicked.
 */
export function LocationPlace() {
  const kept = useQuery(rpcClient.approximateLocation.kept.queryOptions());
  const queryClient = useQueryClient();
  const check = useMutation(
    rpcClient.approximateLocation.get.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: rpcClient.approximateLocation.kept.queryKey(),
        }),
    }),
  );
  const found = check.isSuccess
    ? { looked: true, place: check.data }
    : check.isError
      ? { looked: true, place: null }
      : kept.data;
  if (!found) {
    return null;
  }
  if (!found.looked) {
    return (
      <>
        <span aria-hidden>·</span>
        <Button
          disabled={check.isPending}
          onClick={() => {
            check.mutate();
          }}
          variant="inline-link"
        >
          Check
        </Button>
      </>
    );
  }
  const place = placeLine(found.place ?? undefined);
  return (
    <>
      <span aria-hidden>·</span>
      <span className="truncate">
        {place ? `Near ${place}` : "Couldn’t find a location"}
      </span>
    </>
  );
}
