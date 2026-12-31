import { rpcClient } from "@/client/rpc/client";
import { readModelURI } from "@instrument-org/ai-gateway/client";
import { useQuery } from "@tanstack/react-query";

/** What an account is called, by its connection id. */
export type AccountLabels = ReadonlyMap<string, string>;

/**
 * What each ChatGPT, Claude and Grok account is called, for the
 * subscriptions with two or more accounts here: one that is the only one of
 * its subscription is left out, since the subscription's name says it all.
 */
export function useAccountLabels(): AccountLabels {
  const { data: chatgpt } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  return new Map(
    [chatgpt?.accounts, claude?.accounts, grok?.accounts].flatMap((accounts) =>
      accounts && accounts.length > 1
        ? accounts.map(({ id, label }): [string, string] => [id, label])
        : [],
    ),
  );
}

/** What the account a model runs on is called, where its subscription has several. */
export function accountLabelOf(
  labels: AccountLabels,
  uri: string | undefined,
): string | undefined {
  const id = uri && readModelURI(uri)?.providerConfigId;
  return id ? labels.get(id) : undefined;
}
