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
  const { fromLabel, isAddress } = addressOf(host);
  for (const given of [siteName, applicationName]) {
    const name = clean(given);
    if (name !== "" && name.length <= LONGEST_NAME) {
      return isAddress(name) && name.includes(".") ? fromLabel : name;
    }
  }
  return nameInTitle(host, title) ?? fromLabel;
}

/**
 * What a site is called by its pages' titles: the part of any title, or a
 * part's first word, that is the site's name (`siteAppName`), else a last
 * part at least two of the distinct titles, and half of them, end with
 * ("Tide Tables · Harbor Watch"), else the registrable domain's label
 * capitalized.
 */
export function siteNameOfTitles(
  host: string,
  titles: readonly string[],
): string {
  const distinct = [...new Set(titles.map(clean))].filter(
    (title) => title !== "",
  );
  for (const title of distinct) {
    const named = nameInTitle(host, title);
    if (named !== undefined) {
      return named;
    }
  }
  const endings = new Map<string, number>();
  for (const title of distinct) {
    const parts = title.split(TITLE_SEPARATOR);
    const last = parts.at(-1)?.trim() ?? "";
    if (parts.length >= 2 && last !== "" && last.length <= LONGEST_NAME) {
      endings.set(last, (endings.get(last) ?? 0) + 1);
    }
  }
  const [shared] = [...endings.entries()]
    .filter(([, count]) => count >= Math.max(2, distinct.length / 2))
    .toSorted((a, b) => b[1] - a[1]);
  const { fromLabel } = addressOf(host);
  return shared === undefined || shared[0].includes(".")
    ? fromLabel
    : shared[0];
}

/** The part of a title, or a part's first word, that is the site's name ("BBC Home"); nothing when none is. */
function nameInTitle(
  host: string,
  title: string | undefined,
): string | undefined {
  const { isAddress } = addressOf(host);
  const parts = clean(title).split(TITLE_SEPARATOR);
  const named =
    parts.find((part) => part !== "" && isAddress(part)) ??
    parts.map((part) => part.split(" ")[0] ?? "").find(isAddress);
  return named === undefined || named.includes(".") ? undefined : named;
}

/** The registrable domain's label capitalized (g2.com is "G2"), and whether a name is only the site's address. */
function addressOf(host: string) {
  const options = { allowPrivateDomains: true };
  const label = getDomainWithoutSuffix(host, options) || host;
  const domain = getDomain(host, options) ?? host;
  return {
    fromLabel: label.charAt(0).toUpperCase() + label.slice(1),
    isAddress: (name: string) =>
      [host, domain, label].some((each) => compact(each) === compact(name)),
  };
}

function clean(text: string | undefined): string {
  return (text ?? "").replaceAll(/\s+/gu, " ").trim();
}

/** Letters and digits alone, lowercased, so "The Verge" and theverge.com's label match. */
function compact(text: string): string {
  return text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}
