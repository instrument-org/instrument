import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";

/**
 * Tests an app's connection again, as its Try again does wherever it is
 * offered: a toast says what went wrong when it still does not connect, and
 * `onPassed` hears when it does. Given all of an app's `connections`, a test
 * of the first goes on to the next as each passes, and the toast names the
 * one that failed.
 */
export function useAppTest(
  name: string,
  {
    connections = [],
    onPassed,
  }: {
    connections?: readonly { slug: string; title: string }[];
    onPassed?: () => void;
  } = {},
) {
  const isOneOfSeveral = connections.length > 1;
  const placeOf = (slug: string) =>
    connections.findIndex((connection) => connection.slug === slug);
  const lineOf = (slug: string) => {
    const title = isOneOfSeveral
      ? connections[placeOf(slug)]?.title
      : undefined;
    return title === undefined ? {} : { line: title };
  };
  const test = useMutation(
    rpcClient.workspace.apps.test.mutationOptions({
      onError: (error, input) => {
        toast.error(`Couldn’t test ${name}`, {
          action: tryAgain(input),
          cause: error,
          ...lineOf(input.slug),
        });
      },
      onSuccess: (report, input) => {
        if (report.passed) {
          const next = connections[placeOf(input.slug) + 1];
          if (next === undefined || !isOneOfSeveral) {
            onPassed?.();
          } else {
            test.mutate({ slug: next.slug });
          }
        } else {
          const failure = report.checks.find(
            (check) => check.status === "fail",
          );
          toast.error(`Couldn’t connect ${name}`, {
            action: tryAgain(input),
            cause: failure?.detail.split("\n")[0],
            ...lineOf(input.slug),
          });
        }
      },
    }),
  );
  const tryAgain = (input: Parameters<typeof test.mutate>[0]) => ({
    label: "Try again",
    onClick: () => {
      test.mutate(input);
    },
  });
  return test;
}
