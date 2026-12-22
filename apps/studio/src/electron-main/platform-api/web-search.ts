import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { systemCountry } from "@/electron-main/lib/system-country";
import { getToken } from "@/electron-main/platform-api/utils";
import { type PlatformSearchRequest } from "@instrument-org/workspace/electron";

import { getPlatformApiHeaders } from "./headers";

/**
 * What a web search through the platform is sent with, handed to the host
 * for each search it makes (`platformWebSearch`): the platform's search
 * address, the headers that sign it with the account's token, and the
 * country the system's region names. Nothing while no one is signed in.
 */
export function platformSearchRequest(): Promise<
  PlatformSearchRequest | undefined
> {
  if (!getToken()) {
    return Promise.resolve(undefined);
  }
  return Promise.resolve({
    headers: getPlatformApiHeaders(),
    url: `${platformApiBaseUrl()}/search`,
    userLocation: systemCountry(),
  });
}
