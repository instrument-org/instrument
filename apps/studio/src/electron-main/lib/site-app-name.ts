import { getDomain, getDomainWithoutSuffix } from "tldts";

/** The longest name a page's own words give an app, in characters; anything longer is a tagline. */
const LONGEST_NAME = 40;

/** What separates a page's name from the rest of its title: "G2 - Business Software Reviews", "Walgreens: Pharmacy". */
const TITLE_SEPARATOR = /\s+[|·•–—-]\s+|:\s+/u;

/**
 * What an app made from a site the directory doesn't list is called: the
 * name the site gives itself (`og:site_name`, then `application-name`),
 * else the part of the page's title, or a part's first word, that is the
 * site's name, else the
 * registrable domain's label capitalized (g2.com is "G2"). A name that is
 * only the site's address reads as that label too.
 */
export function siteAppName({
  applicationName,
  host,
  siteName,
  title,
}: {
  applicationName?: string | undefined;
  host: string;
  siteName?: string | undefined;
  title?: string | undefined;
}): string {
  const options = { allowPrivateDomains: true };
  const label = getDomainWithoutSuffix(host, options) || host;
  const domain = getDomain(host, options) ?? host;
  const fromLabel = label.charAt(0).toUpperCase() + label.slice(1);
  const isAddress = (name: string) =>
    [host, domain, label].some((each) => compact(each) === compact(name));
  for (const given of [siteName, applicationName]) {
    const name = clean(given);
    if (name !== "" && name.length <= LONGEST_NAME) {
      return isAddress(name) && name.includes(".") ? fromLabel : name;
    }
  }
  const parts = clean(title).split(TITLE_SEPARATOR);
  // A part that is the name, else a part's first word that is ("BBC Home").
  const named =
    parts.find((part) => part !== "" && isAddress(part)) ??
    parts.map((part) => part.split(" ")[0] ?? "").find(isAddress);
  return named === undefined || named.includes(".") ? fromLabel : named;
}

function clean(text: string | undefined): string {
  return (text ?? "").replaceAll(/\s+/gu, " ").trim();
}

/** Letters and digits alone, lowercased, so "The Verge" and theverge.com's label match. */
function compact(text: string): string {
  return text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}
