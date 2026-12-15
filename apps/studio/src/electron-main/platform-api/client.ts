import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { recordPersonAction } from "@/electron-main/lib/actions";
import { setDefaultModel } from "@/electron-main/lib/set-default-model";
import { createORPCClient } from "@orpc/client";
import { APP_NAME, isExpectedNetworkError } from "@instrument-org/shared";
import { RPCLink } from "@orpc/client/fetch";
import { DedupeRequestsPlugin } from "@orpc/client/plugins";
import { type ContractRouterClient } from "@orpc/contract";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient } from "@tanstack/query-core";
import { isEqual } from "radashi";

import { type contract } from "./contract";
import { getPlatformApiHeaders } from "./headers";
import { PATHS_TO_DEDUPE } from "./paths-to-dedupe";
import {
  isPlatformApiUnreachable,
  notePlatformApiAnswered,
  notePlatformApiFailed,
} from "./reachability";
import { forgetRefusedToken } from "./utils";

const RPC_LINK = new RPCLink({
  // A 401 means the session behind the token is gone, so the token goes too,
  // the way a sign-out takes it.
  fetch: async (request, init) => {
    let response: Response;
    try {
      response = await fetch(request, init);
    } catch (error) {
      notePlatformApiFailed(error);
      throw error;
    }
    notePlatformApiAnswered();
    if (
      response.status === 401 &&
      forgetRefusedToken(request.headers.get("authorization"))
    ) {
      recordPersonAction({
        by: "app",
        did: "signed out",
        kind: "account",
        name: APP_NAME,
      });
      void setDefaultModel({ replacing: "ours" });
    }
    return response;
  },
  headers: getPlatformApiHeaders,
  plugins: [
    new DedupeRequestsPlugin({
      filter: ({ path }) => {
        return PATHS_TO_DEDUPE.some((rpcPath) => isEqual(rpcPath, path));
      },
      groups: [
        {
          condition: () => true,
          context: {},
        },
      ],
    }),
  ],
  url: () => `${platformApiBaseUrl()}/rpc`,
});

const baseClient: ContractRouterClient<typeof contract> =
  createORPCClient(RPC_LINK);
export const platformApiRpcClient = createTanstackQueryUtils(baseClient);

export const platformApiQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A server known not to be listening is not asked again on a timer per
      // query; reachability refetches them all once it answers.
      retry: (failureCount, error) =>
        failureCount < 3 &&
        !(isPlatformApiUnreachable() && isExpectedNetworkError(error)),
      staleTime: 30_000,
    },
  },
});
