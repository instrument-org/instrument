/**
 * A host as a person reads it, without a leading `www.`, which most sites
 * answer to either way: `www.nytimes.com` is `nytimes.com`. A host that is
 * nothing but `www.` and one label (`www.com`) is kept whole.
 */
export function withoutWww(host: string): string {
  return host.replace(/^www\.(?=.+\.)/i, "");
}
