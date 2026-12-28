import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { shownName } from "@instrument-org/shared";
import { useEffect, useState } from "react";

import {
  type CardFile,
  type CardLink,
  type CardPlace,
  howMany,
} from "./chat-card-parts";

/** How long the folded card says what a reply added, in ms. */
const SAID_FOR = 4000;

/** What a reply just added, in words, with the one file or place it is where it is one. */
export interface CardNews {
  file?: CardFile;
  place?: CardPlace;
  words: string;
}

/** Each file and link by an id, a file with its version. */
type Seen = ReadonlyMap<string, number>;

const fileId = (file: Pick<CardFile, "path">) => `file:${file.path}`;
const linkId = (link: Pick<CardLink, "url">) => `link:${link.url}`;

export function seenIn(
  files: readonly CardFile[],
  links: readonly CardLink[],
): Seen {
  return new Map([
    ...files.map((file) => [fileId(file), file.version ?? 1] as const),
    ...links.map((link) => [linkId(link), 1] as const),
  ]);
}

/** What the replies added to the card since `seen`; nothing for what the person sent. */
export function newsSince(
  seen: Seen,
  files: readonly CardFile[],
  places: readonly CardPlace[],
): CardNews | undefined {
  const made = files.filter((file) => !file.isSent);
  const added = made.filter((file) => !seen.has(fileId(file)));
  const links = places.flatMap((place) =>
    place.links
      .filter((link) => !seen.has(linkId(link)))
      .map((link) => ({ link, place })),
  );
  const [file] = added;
  const [link] = links;
  if (file && added.length === 1 && !link) {
    return { file, words: `Added ${shownName(file.path)}` };
  }
  if (link && links.length === 1 && !file) {
    return { place: link.place, words: `Added ${link.place.name} link` };
  }
  if (file || link) {
    return {
      words: `Added ${[
        ...(file ? [howMany(added.length, "file")] : []),
        ...(link ? [howMany(links.length, "link")] : []),
      ].join(", ")}`,
    };
  }
  const updated = made.filter(
    (each) => (each.version ?? 1) > (seen.get(fileId(each)) ?? 1),
  );
  const [first] = updated;
  return first && updated.length === 1
    ? { file: first, words: `Updated ${shownName(first.path)}` }
    : first && { words: `Updated ${howMany(updated.length, "file")}` };
}

/**
 * What a reply added to the card since its chat came on screen, for a few
 * seconds after. In a tab behind another it waits, and is said as the tab
 * comes up.
 */
export function useCardNews({
  files,
  isLoaded,
  links,
  places,
}: {
  files: readonly CardFile[];
  /** Whether the chat's files and links have been read at all, before which nothing is new. */
  isLoaded: boolean;
  /** Every link of the chat's, those no place in the card has included. */
  links: readonly CardLink[];
  places: readonly CardPlace[];
}): CardNews | undefined {
  const isActive = useIsActiveTab();
  const [seen, setSeen] = useState<Seen>();
  const [news, setNews] = useState<CardNews>();
  if (isLoaded && !seen) {
    setSeen(seenIn(files, links));
  }
  const fresh = seen && newsSince(seen, files, places);
  if (fresh) {
    // A link whose place is not in the card yet stays unseen until it is.
    setSeen(
      new Map([
        ...seen,
        ...seenIn(
          files,
          places.flatMap((place) => place.links),
        ),
      ]),
    );
    setNews(fresh);
  }
  useEffect(() => {
    if (!news || !isActive) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setNews(undefined);
    }, SAID_FOR);
    return () => {
      clearTimeout(timer);
    };
  }, [isActive, news]);
  return news;
}
