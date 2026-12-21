// The addresses an app may be at. Kept free of imports, since the window
// reads it too.

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "[::1]" ||
    host === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

/**
 * Whether a host, as the URL parser spells it, is on the network this
 * computer sits on by its address alone: a `.local` name, or a private
 * (RFC 1918, IPv6 unique local) or link-local IP. Never a name that only
 * resolves to one, which a public domain can.
 */
export function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return (
    /^[^:]+\.local$/.test(host) ||
    /^(?:10\.\d{1,3}|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}$/.test(
      host,
    ) ||
    /^(?:fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):[0-9a-f:]*$/.test(host)
  );
}

/**
 * Only https, plus plain http for loopback hosts (local services, tests).
 * Each hop is checked again at request time (`checkAppUrl`); this only
 * validates the shape of the configured base.
 */
export function isAllowedBaseUrl(value: string): boolean {
  const url = URL.parse(value);
  return (
    url !== null &&
    url.username === "" &&
    url.password === "" &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" && isLoopbackHost(url.hostname)))
  );
}

/**
 * Whether a web app can be at an address: anywhere an API or MCP app can,
 * plus plain http on the local network, where a server at home has no
 * certificate. A web app is opened in the window's browser and holds no
 * credential Instrument would send there.
 */
export function isWebAppAddress(value: string): boolean {
  const url = URL.parse(value);
  return (
    isAllowedBaseUrl(value) ||
    (url?.protocol === "http:" &&
      url.username === "" &&
      url.password === "" &&
      isLocalNetworkHost(url.hostname))
  );
}
