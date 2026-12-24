import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";

/**
 * Tests an app's connection again, as its Try again does wherever it is
 * offered: a toast says what went wrong when it still does not connect, and
 * `onPassed` hears when it does.
 */
export function useAppTest(
  name: string,
  { onPassed }: { onPassed?: () => void } = {},
) {
  const test = useMutation(
    rpcClient.apps.test.mutationOptions({
      onError: (error, input) => {
        toast.error(`Couldn’t test ${name}`, {
          action: tryAgain(input),
          cause: error,
        });
      },
      onSuccess: (report, input) => {
        if (report.passed) {
          onPassed?.();
        } else {
          const failure = report.checks.find(
            (check) => check.status === "fail",
          );
          toast.error(`Couldn’t connect ${name}`, {
            action: tryAgain(input),
            cause: failure?.detail.split("\n")[0],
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
