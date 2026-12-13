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
        <button
          className="font-medium text-foreground underline decoration-foreground/25 underline-offset-2 hover:decoration-foreground/50 disabled:opacity-50"
          disabled={check.isPending}
          onClick={() => {
            check.mutate();
          }}
          type="button"
        >
          Check
        </button>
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
