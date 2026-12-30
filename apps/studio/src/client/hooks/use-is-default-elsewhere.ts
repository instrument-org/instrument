import { rpcClient } from "@/client/rpc/client";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

/**
 * Whether new chats start on a model that isn't Instrument's, so a plan or
 * trial that starts leaves them there unless the person picks another.
 * Undefined until the default is read.
 */
export function useIsDefaultElsewhere(): boolean | undefined {
  const { data: defaultURI, isPending } = useQuery(
    rpcClient.workspace.models.live.storedDefaultModelURI.experimental_liveOptions(),
  );
  if (isPending) {
    return undefined;
  }
  const parsed = defaultURI && AIGatewayModelURI.parse(defaultURI);
  return (
    !!parsed &&
    parsed.ok &&
    parsed.value.params.provider !== OUR_PROVIDER_CONFIG.type
  );
}
