import { type SiteInRow } from "@/client/lib/group-by-site";

import { Favicon, FaviconFallback } from "./favicon";

/**
 * A site's icon in a row of them, naming its hosts on hover. A host with no
 * icon of its own, as one a site keeps its documents on, shows its site's,
 * and a site with none a globe, each in the same place, so nothing beside it
 * moves.
 */
export function SiteMark({ domain, hosts, url }: SiteInRow) {
  return (
    <Favicon
      className="size-3.5"
      fallback={
        <span className="flex">
          <Favicon
            className="size-3.5"
            fallback={
              <span aria-hidden className="flex">
                <FaviconFallback className="size-3.5" label="" />
              </span>
            }
            hasTooltip={false}
            url={`https://${domain}`}
          />
        </span>
      }
      tooltip={hosts.join(", ")}
      url={url}
    />
  );
}
