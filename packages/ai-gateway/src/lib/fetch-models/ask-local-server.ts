import ms from "ms";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { baseURLWithDefault } from "../providers/base-url-with-default";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

const ASK_TIMEOUT = ms("3 seconds");

export type LocalServerConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

/**
 * What a local model server answers at an address of its own, outside the
 * OpenAI API. Undefined where it has none there or does not answer in time.
 */
export async function askLocalServer(
  config: LocalServerConfig,
  path: string,
): Promise<unknown> {
  const root = baseURLWithDefault(config)
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const headers = new Headers();
  setProviderAuthHeaders(headers, config);
  try {
    const response = await fetch(`${root}${path}`, {
      headers,
      signal: AbortSignal.timeout(ASK_TIMEOUT),
    });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}
