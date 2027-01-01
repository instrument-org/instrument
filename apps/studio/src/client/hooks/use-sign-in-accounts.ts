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
    accounts: readonly Omit<SignInAccount, "type">[] = [],
  ) =>
    accounts.map(({ address, id, label, name }) => ({
      address,
      id,
      label,
      name,
      type,
    }));
  return [
    ...of("chatgpt-account", chatgpt?.accounts),
    ...of("claude-account", claude?.accounts),
    ...of("grok-account", grok?.accounts),
  ];
}
