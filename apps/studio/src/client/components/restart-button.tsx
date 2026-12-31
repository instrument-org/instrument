import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation } from "@tanstack/react-query";

/**
 * Restarts the app, asking about running work first, for a change to the
 * computer's own settings that reaches the app only at its next start.
 * Quitting may only put the windows away, which starts nothing again.
 */
export function RestartButton() {
  const restart = useMutation(
    rpcClient.notices.restart.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t restart ${APP_NAME}`, { cause: error });
      },
    }),
  );
  return (
    <Button
      disabled={restart.isPending}
      onClick={() => {
        restart.mutate(undefined);
      }}
      size="sm"
    >
      Restart
    </Button>
  );
}
