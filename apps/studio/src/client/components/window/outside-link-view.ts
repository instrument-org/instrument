import { keptAtom } from "@/client/lib/kept-state";
import { type OutsideLinkItem } from "@/shared/outside-links-list";

import { dayHeading } from "./chats";

/** How the whole list of links draws its rows: titles alone, or each under or beside a picture of what it opens. */
export const OUTSIDE_LINK_LOOKS = [
  "titles",
  "smallPictures",
  "largePictures",
] as const;
export type OutsideLinkLook = (typeof OUTSIDE_LINK_LOOKS)[number];

/** What the whole list of links puts its headings over: each day's links, or each topic's. */
export const OUTSIDE_LINK_GROUPINGS = ["date", "topic"] as const;
export type OutsideLinkGrouping = (typeof OUTSIDE_LINK_GROUPINGS)[number];

/** The look the person picked for the list of links, the same in every window. */
export const outsideLinkLookAtom = keptAtom<OutsideLinkLook>(
  "view",
  "outside-links-look.v1",
  "titles",
  (value, initial) =>
    OUTSIDE_LINK_LOOKS.find((look) => look === value) ?? initial,
);

/** The headings the person picked for the list of links, the same in every window. */
export const outsideLinkGroupingAtom = keptAtom<OutsideLinkGrouping>(
  "view",
  "outside-links-grouping.v1",
  "date",
  (value, initial) =>
    OUTSIDE_LINK_GROUPINGS.find((grouping) => grouping === value) ?? initial,
);

/** What the links no link named a `group` for are listed under. */
const NO_TOPIC_LABEL = "No topic";

/** The links under one heading. */
export interface OutsideLinkGroup<T> {
  heading: string;
  /** What names the group in the list, apart from what its heading says. */
  id: string;
  links: T[];
}

/**
 * Links, newest first, under their headings: by day, or by topic with the
 * topic of the newest link first and the links with none last. Topics that
 * differ only in case are one, as a link's `group` names one tab group
 * whatever its case, and it goes by its newest link's spelling.
 */
export function groupOutsideLinks<
  T extends Pick<OutsideLinkItem, "at" | "topic">,
>(
  links: readonly T[],
  grouping: OutsideLinkGrouping,
  now: Date,
): OutsideLinkGroup<T>[] {
  const groups = new Map<string, OutsideLinkGroup<T>>();
  for (const link of links) {
    const heading =
      grouping === "date"
        ? dayHeading(new Date(link.at), now)
        : (link.topic ?? NO_TOPIC_LABEL);
    const id =
      grouping === "date"
        ? `day:${heading}`
        : link.topic === undefined
          ? "none"
          : `topic:${link.topic.toLowerCase()}`;
    const group = groups.get(id);
    if (group) {
      group.links.push(link);
    } else {
      groups.set(id, { heading, id, links: [link] });
    }
  }
  const { none, rest } = {
    none: groups.get("none"),
    rest: [...groups.values()].filter((group) => group.id !== "none"),
  };
  return none ? [...rest, none] : rest;
}
