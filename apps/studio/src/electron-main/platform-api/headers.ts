import { getAnonymousPlatformApiHeaders } from "./anonymous-headers";
import { getToken } from "./utils";

export { getAnonymousPlatformApiHeaders };

export function getPlatformApiHeaders() {
  const token = getToken();
  const baseHeaders = getAnonymousPlatformApiHeaders();
  if (!token) {
    return baseHeaders;
  }
  return {
    ...baseHeaders,
    authorization: `Bearer ${token}`,
  };
}
