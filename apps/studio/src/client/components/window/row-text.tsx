import { parentSegmentFromPath } from "@instrument-org/shared";
import { targetOfAddress } from "@/shared/bookmark-address";
import { type ReactNode } from "react";

import { siteOf } from "@/shared/window/omnibar-match";

/**
 * A command menu row's words: the name, cut short first, then one smaller
 * muted word for where it lives, as the address field's list writes it.
 */
export function RowText({
  name,
  where,
}: {
  name: ReactNode;
  where?: string | undefined;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="min-w-0 truncate">{name}</span>
      {where ? (
        <span className="max-w-[40%] shrink-0 truncate text-xs font-normal text-muted-foreground">
          {where}
        </span>
      ) : null}
    </span>
  );
}

/** Where what an address names lives, as a row says it: a page's site, or the folder a file or a folder is in. */
export function whereOfAddress(address: string): string | undefined {
  const target = targetOfAddress(address);
  return target?.kind === "page"
    ? siteOf(target.url)
    : target?.kind === "path"
      ? parentSegmentFromPath(target.path)
      : undefined;
}
