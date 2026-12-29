import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismiss } from "@/client/lib/dismissals";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { chatOfTab } from "@/shared/window/tab-model";
import {
  type ChatId,
  offerFilingTurnsDown,
} from "@instrument-org/workspace/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";

import {
  chatListOptions,
  type ChatRowPainting,
  paintChatRow,
} from "./chat-list-query";
import { projectReadAs } from "./project-wells";
import { windowTabsAtom } from "./window-tabs";

/**
 * Files a chat under a project, or under none with `null`, and paints the
 * pill from the click rather than from the round trip: the list beside the
 * chat is a live read of every chat's messages, re-run on the change, and
 * the pill waiting on that read made filing feel slow.
 *
 * Filing a chat turns down the project offer of a tab group it is in whose
 * well is another project's (`offerFilingTurnsDown`), before the chat moves,
 * so picking a project never brings up an offer to move the chat back out.
 */
export function useSetChatProject() {
  const queryClient = useQueryClient();
  const store = useStore();
  const dismiss = useDismiss();
  const mutation = useMutation(
    rpcClient.workspace.chats.setProject.mutationOptions<ChatRowPainting>({
      onError: (error, { id }, painting) => {
        painting?.failed();
        toast.error("Couldn’t change the chat’s project", {
          cause: error,
          line: queryClient
            .getQueryData(chatListOptions().queryKey)
            ?.find((chat) => chat.id === id)?.title,
        });
      },
      onMutate: (input) =>
        paintChatRow(queryClient, input.id, {
          project: input.project ?? undefined,
        }),
      onSuccess: (at, _input, painting) => {
        painting.landed(at);
      },
    }),
  );
  return (id: ChatId, project: null | string) => {
    const { groups, tabs } = store.get(windowTabsAtom);
    const projects =
      queryClient.getQueryData(
        rpcClient.workspace.projects.list.queryOptions().queryKey,
      ) ?? [];
    const turnedDown = offerFilingTurnsDown({
      filedUnder: project,
      readAs: (each) => projectReadAs(each, projects),
      wells: tabs.flatMap((tab) => {
        const well =
          tab.group !== undefined && chatOfTab(tab) === id
            ? groups?.[tab.group]?.project
            : undefined;
        return well === undefined ? [] : [well];
      }),
    });
    if (turnedDown !== undefined) {
      dismiss(dismissalKey.projectOffer(id), turnedDown);
    }
    mutation.mutate({ id, project });
  };
}
