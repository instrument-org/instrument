import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

/**
 * In the place of a chat, or of a window that couldn't open, once no run of
 * the workspace's host process follows, so nothing opens until the app
 * restarts: the words of Help's notice for it (`chatsStoppedNotice`), and
 * its restart where Help offers one, which a build that cannot restart
 * itself does not.
 */
export function ChatsStopped() {
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  const canRestart = notices.some(
    ({ action }) => action !== undefined && "restart" in action,
  );
  return (
    <div className="flex size-full items-center justify-center p-6">
      <Alert className="max-w-md" variant="warning">
        <AlertTitle>{APP_NAME} needs to restart</AlertTitle>
        <AlertDescription className="flex flex-col gap-4">
          <p>{`${APP_NAME} ran into a problem and can’t continue your chats until it restarts.`}</p>
          {canRestart && (
            <div className="flex gap-2">
              <Button
                onClick={() => {
                  rpcClient.notices.restart.call().catch((error: unknown) => {
                    toast.error(`Couldn’t restart ${APP_NAME}`, {
                      cause: error,
                    });
                  });
                }}
              >
                Restart
              </Button>
            </div>
          )}
        </AlertDescription>
      </Alert>
    </div>
  );
}
