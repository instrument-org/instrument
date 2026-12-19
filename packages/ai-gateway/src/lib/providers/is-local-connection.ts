import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { baseURLWithDefault } from "./base-url-with-default";

/**
 * Whether a connection's server is on this computer or its local network
 * (Ollama, LM Studio, a llama.cpp server on another machine at home), so it
 * answers with no internet.
 */
export function isLocalConnection(
  config: Pick<AIGatewayProviderConfig.Type, "baseURL" | "type">,
): boolean {
  let hostname: string;
  try {
    hostname = new URL(baseURLWithDefault(config)).hostname;
  } catch {
    return false;
  }
  return isLocalHostname(hostname.toLowerCase().replace(/^\[|\]$/g, ""));
}

function isLocalHostname(host: string): boolean {
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1"
  ) {
    return true;
  }
  if (host.includes(":")) {
    // fc00::/7 unique local, fe80::/10 link local.
    return /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  }
  const octets = host.split(".");
  if (octets.length !== 4 || !octets.every((part) => /^\d{1,3}$/.test(part))) {
    return false;
  }
  const [a = 0, b = 0] = octets.map(Number);
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}
