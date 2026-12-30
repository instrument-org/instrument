import { rpcClient } from "@/client/rpc/client";
import { useQueries } from "@tanstack/react-query";
import { unique } from "radashi";

/** The name each of these computers goes by, by its device, once read. */
export function useComputerNames(
  devices: readonly string[],
): ReadonlyMap<string, string> {
  const asked = unique(devices);
  const answers = useQueries({
    queries: asked.map((device) =>
      rpcClient.workspace.chats.computer.queryOptions({ input: { device } }),
    ),
  });
  return new Map(
    asked.flatMap((device, index) => {
      const name = answers[index]?.data?.name;
      return name === undefined ? [] : [[device, name] as const];
    }),
  );
}
