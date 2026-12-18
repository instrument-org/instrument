import { WindowContext } from "@/client/components/window/context";
import { type OpenAsk } from "@/client/components/window/open-ask";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { safe } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";

/**
 * Opens the workspace's instructions, the ones every chat follows, as a
 * file of the window, making an empty `AGENTS.md` first where there is
 * none, where `ask` places it (a plain click's place where left out).
 * Undefined outside an app window, which has no tab to open it in.
 */
export function useEditWorkspaceInstructions(ask?: OpenAsk) {
  const appWindow = useContext(WindowContext);
  const queryClient = useQueryClient();
  if (!appWindow) {
    return undefined;
  }
  return async () => {
    const [error, made] = await safe(
      rpcClient.workspace.instructions.create.call(),
    );
    if (error) {
      toast.error("Couldn’t create the instructions", { cause: error });
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.instructions.key(),
    });
    appWindow.openScreen(fileHref(made.path), ask);
  };
}
