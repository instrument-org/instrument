import { type SignInAccount } from "@/client/lib/sign-in-accounts";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/** Every ChatGPT, Claude and Grok account this computer has, each subscription's once its status answers. */
export function useSignInAccounts(): readonly SignInAccount[] {
  const { data: chatgpt } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  const of = (
    type: SignInAccount["type"],
    accounts: readonly { id: string; label: string }[] = [],
  ) => accounts.map(({ id, label }) => ({ id, label, type }));
  return [
    ...of("chatgpt-account", chatgpt?.accounts),
    ...of("claude-account", claude?.accounts),
    ...of("grok-account", grok?.accounts),
  ];
}
