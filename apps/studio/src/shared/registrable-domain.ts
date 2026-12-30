import { getDomain } from "tldts";

/**
 * The site a host or a cookie's domain is part of, by its registrable domain
 * (`accounts.google.com` and `.google.com` are both `google.com`,
 * `someone.github.io` is itself), or the host itself where it has none
 * (`localhost`, an IP address).
 */
export function registrableDomainOf(host: string): string {
  const bare = host.replace(/^\./, "");
  return getDomain(bare, { allowPrivateDomains: true }) ?? bare;
}
