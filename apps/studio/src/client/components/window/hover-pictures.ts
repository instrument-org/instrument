import { type WindowTab } from "@/shared/window/window-tab";
import { atom, useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { useMemo } from "react";

import { type GroupLayout } from "@/shared/window/tab-model";

/** A picture on hand: when it was taken and what it is shown of. */
export interface HoverPicture {
  at: number;
  /** How wide it is for its height; none for one that would not load. */
  ratio?: number;
  shows: string;
  url: string;
}

/** The pictures on hand, by key (`groupPictureKey`, `tabPictureKey`). */
export const hoverPicturesAtom = atom<ReadonlyMap<string, HoverPicture>>(
  new Map<string, HoverPicture>(),
);

export const groupPictureKey = (group: string) => `group:${group}`;
export const tabPictureKey = (tab: string) => `tab:${tab}`;

/** What a tab shows, which its picture is of: its address. */
export function tabShows(tab: WindowTab): string {
  return tab.kind === "page" ? (tab.url ?? tab.openedUrl ?? "") : tab.href;
}

/**
 * What a group's picture is shown of: the group, whatever its tabs have moved
 * on to since. A page whose address changes behind the group would otherwise
 * leave it without one.
 */
export const GROUP_SHOWS = "group";

/**
 * What a group has up: the tab up on each side. A capture that began with
 * one thing up and came back with another is told by it.
 */
export function groupShows(layout: GroupLayout): string {
  return JSON.stringify(
    layout.sides.map((side) => {
      const up = side.tabs.find((tab) => tab.id === side.up);
      return up ? [up.id, tabShows(up)] : [];
    }),
  );
}

/** The address of a key's picture, where there is one of what it shows. */
function pictureUrl(
  pictures: ReadonlyMap<string, HoverPicture>,
  key: string,
  shows: string,
): string | undefined {
  const picture = pictures.get(key);
  return picture?.shows === shows ? picture.url : undefined;
}

/**
 * A group's picture (`pictureUrl`), read for the group alone, so a picture
 * taken of another group leaves its reader as it was.
 */
export function useGroupPicture(group: string): string | undefined {
  const picture = useMemo(
    () =>
      selectAtom(hoverPicturesAtom, (held) =>
        pictureUrl(held, groupPictureKey(group), GROUP_SHOWS),
      ),
    [group],
  );
  return useAtomValue(picture);
}

/**
 * The pictures of these tabs, by tab id (`pictureUrl`): the same map until
 * one of theirs changes, so a strip draws its tabs again for a picture of one
 * of its own only.
 */
export function useTabPictures(
  tabs: readonly WindowTab[],
): ReadonlyMap<string, string> {
  const wanted = tabs.map((tab) => `${tab.id}\t${tabShows(tab)}`).join("\n");
  const pictures = useMemo(
    () =>
      selectAtom(
        hoverPicturesAtom,
        (held) =>
          new Map(
            wanted.split("\n").flatMap((line) => {
              const [id = "", shows = ""] = line.split("\t");
              const url = pictureUrl(held, tabPictureKey(id), shows);
              return url === undefined ? [] : [[id, url] as const];
            }),
          ),
        (a, b) =>
          a.size === b.size && [...a].every(([id, url]) => b.get(id) === url),
      ),
    [wanted],
  );
  return useAtomValue(pictures);
}

/**
 * How wide each of these tabs' pictures is for its height, by tab id, for
 * the ones `useTabPictures` gives: the same map until one of theirs changes.
 */
export function useTabPictureRatios(
  tabs: readonly WindowTab[],
): ReadonlyMap<string, number> {
  const wanted = tabs.map((tab) => `${tab.id}\t${tabShows(tab)}`).join("\n");
  const ratios = useMemo(
    () =>
      selectAtom(
        hoverPicturesAtom,
        (held) =>
          new Map(
            wanted.split("\n").flatMap((line) => {
              const [id = "", shows = ""] = line.split("\t");
              const picture = held.get(tabPictureKey(id));
              return picture?.shows === shows && picture.ratio !== undefined
                ? [[id, picture.ratio] as const]
                : [];
            }),
          ),
        (a, b) =>
          a.size === b.size &&
          [...a].every(([id, ratio]) => b.get(id) === ratio),
      ),
    [wanted],
  );
  return useAtomValue(ratios);
}
