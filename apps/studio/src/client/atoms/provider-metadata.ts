import { atomWithoutSuspense } from "@/client/lib/atom-without-suspense";
import { logger } from "@/client/lib/logger";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type AIProviderType } from "@instrument-org/shared";
import { atom } from "jotai";
import { sort } from "radashi";

/** What the app knows of a provider, with the models its key makes media with. */
export type AddableProvider =
  RPCOutput["providerConfig"]["metadata"]["list"][number];

interface ProviderMetadataData {
  /** The providers added with a key or an address, in the order they are listed. */
  addableProviders: AddableProvider[];
  providerMetadataMap: Map<AIProviderType, AddableProvider>;
}

const defaultProviderMetadata: ProviderMetadataData = {
  addableProviders: [],
  providerMetadataMap: new Map(),
};

/** The providers most people bring a key from, first in the list. */
const LEADING: AIProviderType[] = [
  "openrouter",
  "anthropic",
  "openai",
  "google",
];

const baseProviderMetadataAtom = atom(async () => {
  try {
    const list = await rpcClient.providerConfig.metadata.list.call();
    return {
      addableProviders: sort(
        list.filter((provider) => provider.canAddManually),
        ({ type }) => {
          const place = LEADING.indexOf(type);
          return place !== -1
            ? place
            : // A server the app has no name for goes after those it knows.
              LEADING.length + Number(type === "openai-compatible");
        },
      ),
      providerMetadataMap: new Map(list.map((item) => [item.type, item])),
    };
  } catch (error) {
    logger.error(`Error fetching provider metadata`, error);
    return defaultProviderMetadata;
  }
});

export const providerMetadataAtom = atomWithoutSuspense(
  baseProviderMetadataAtom,
  defaultProviderMetadata,
);
