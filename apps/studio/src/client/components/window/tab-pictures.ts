import { rpcClient } from "@/client/rpc/client";
import { type WindowTab } from "@/shared/window/window-tab";
import { safe } from "@orpc/client";
import { atom, type createStore, useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { useMemo } from "react";

import { groupPictureKey, tabPictureKey } from "@/shared/tab-pictures";
import { type GroupLayout } from "@/shared/window/tab-model";

/** A picture on hand: when it was asked for and what it is shown of. */
export interface TabPicture {
  at: number;
  /** How wide it is for its height. */
  ratio: number;
  shows: string;
  url: string;
}

/** The pictures on hand, by key (`shared/tab-pictures.ts`). */
export const tabPicturesAtom = atom<ReadonlyMap<string, TabPicture>>(
  new Map<string, TabPicture>(),
);

type Store = ReturnType<typeof createStore>;

/** The addresses of pictures thrown away, so none still loading as it was is put on hand. */
const thrownAway = new Set<string>();

/**
 * Puts pictures the main process answered with on hand, each once it has
 * loaded, so a card draws one with itself, in the picture's own shape. Loaded
 * and not decoded: a window reads every tab's and group's as it comes up, and
 * each is megabytes once decoded. One older than the one on hand, or that
 * does not load, is passed over.
 */
export async function holdPictures(
  store: Store,
  kept: (Omit<TabPicture, "ratio"> & { key: string })[],
) {
  const isNewer = ({ at, key }: { at: number; key: string }) =>
    (store.get(tabPicturesAtom).get(key)?.at ?? 0) < at;
  const loaded = await Promise.all(
    kept.filter(isNewer).map(async ({ key, ...picture }) => {
      const image = new Image();
      await new Promise((resolve) => {
        image.addEventListener("load", resolve);
        image.addEventListener("error", resolve);
        image.src = picture.url;
      });
      const ratio = image.naturalWidth / image.naturalHeight;
      return { key, picture: { ...picture, ratio } };
    }),
  );
  const fresh = loaded.filter(
    ({ key, picture }) =>
      picture.ratio > 0 &&
      !thrownAway.has(picture.url) &&
      isNewer({ at: picture.at, key }),
  );
  if (fresh.length > 0) {
    store.set(
      tabPicturesAtom,
      (held) =>
        new Map([
          ...held,
          ...fresh.map(({ key, picture }) => [key, picture] as const),
        ]),
    );
  }
}

/** Reads in the pictures kept of what is asked for, and lets go of one on hand that is no longer kept. */
export async function readPictures(
  store: Store,
  wanted: { key: string; shows: string }[],
) {
  const held = store.get(tabPicturesAtom);
  const { data } = await safe(rpcClient.tabPictures.read.call({ wanted }));
  if (!data) {
    return;
  }
  const found = new Set(data.map(({ key }) => key));
  dropPictures(
    store,
    wanted.flatMap(({ key, shows }) => {
      const picture = held.get(key);
      return picture?.shows === shows && !found.has(key) ? [picture.url] : [];
    }),
  );
  await holdPictures(store, data);
}

/** Lets go of pictures thrown away, by their addresses. */
export function dropPictures(store: Store, urls: string[]) {
  for (const url of urls) {
    thrownAway.add(url);
  }
  store.set(tabPicturesAtom, (held) => {
    const left = [...held].filter(([, { url }]) => !thrownAway.has(url));
    return left.length === held.size ? held : new Map(left);
  });
}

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
  pictures: ReadonlyMap<string, TabPicture>,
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
      selectAtom(tabPicturesAtom, (held) =>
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
        tabPicturesAtom,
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
        tabPicturesAtom,
        (held) =>
          new Map(
            wanted.split("\n").flatMap((line) => {
              const [id = "", shows = ""] = line.split("\t");
              const picture = held.get(tabPictureKey(id));
              return picture?.shows === shows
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
