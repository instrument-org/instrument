import {
  joinHostPath,
  relativeHostPath,
} from "@/shared/window/host-path";
import {
  fileUrlOf,
  hostPathOfFileUrl,
  movedHostAddress,
} from "@/shared/file-url";
import { type OutsideLinkItem } from "@/shared/outside-links-list";
import {
  type SyncedOp,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import { createHash } from "node:crypto";
import { omit } from "radashi";
import { z } from "zod";

/**
 * The list of what links from outside opened, over the workspace's
 * `outsidelinks` synced store: a key per file, folder or page,
 * `link/<hash of its address>`, so the same one opened on two computers is
 * one key and the newest record of it wins.
 *
 * An address is kept so every computer reads it as its own: a file in the
 * Instrument folder by its place there (`workspace:Files/plan.html`), one in
 * the home folder by its place there (`home:notes/plan.html`), and anything
 * else as it is (`file:///Volumes/Disk/plan.html`, `https://…`). A folder's
 * ends in a slash. The Instrument folder is looked in first, since it is
 * usually in the home folder and rarely at one place there on every computer.
 */

const PREFIX = "link/";

/** The folders of this computer an address is kept against. */
export interface LinkPlaces {
  home: string;
  workspace: string;
}

/**
 * What is kept of one. A key this build does not read is written back as it
 * was found, so a later build's fields outlive a change made here.
 */
const LinkValueSchema = z.object({
  address: z.string().min(1),
  at: z.number(),
  hosted: z.literal(true).optional().catch(undefined),
  topic: z.string().min(1).optional().catch(undefined),
});

const READ_FIELDS = Object.keys(LinkValueSchema.shape);

/** One thing a link named, as it is added to the list. */
export type AddedLink = Pick<OutsideLinkItem, "hosted" | "url">;

export function createOutsideLinkStore({
  now = Date.now,
  onChange,
  places,
  store,
}: {
  now?: () => number;
  /** Told of every change, made here or arriving from another computer. */
  onChange: () => void;
  places: LinkPlaces;
  store: SyncedStore;
}) {
  const stop = store.subscribe(onChange);
  return {
    /**
     * Puts what one link named at the top of the list, in the link's order.
     * One already there moves up, under the link's topic, or the one it had
     * where the link names none.
     */
    add: (links: readonly AddedLink[], topic?: string): Promise<void> =>
      store.exclusive(async () => {
        const at = now();
        await store.apply(
          links.map(({ hosted, url }, index): SyncedOp => {
            const address = keptAddressOf(url, places);
            const key = keyOf(address);
            const was = store.get(key);
            const kept = LinkValueSchema.safeParse(was).data;
            const under = topic ?? kept?.topic;
            return {
              key,
              t: "set",
              value: {
                ...unreadOf(was),
                address,
                // A link's first is its newest, so it tops the rest of it.
                at: at - index,
                ...(hosted ? { hosted } : {}),
                ...(under === undefined ? {} : { topic: under }),
              },
            };
          }),
        );
      }),
    /**
     * Takes off the list what links opened from `since` on, or all of it, and
     * answers with what puts those back, but for one opened again meanwhile.
     */
    clear: (since?: number): Promise<() => Promise<void>> =>
      store.exclusive(async () => {
        const taken = [...store.entries(PREFIX)].filter(
          ([, value]) =>
            since === undefined ||
            (LinkValueSchema.safeParse(value).data?.at ?? 0) >= since,
        );
        await store.apply(taken.map(([key]): SyncedOp => ({ key, t: "del" })));
        return () =>
          store.exclusive(async () => {
            await store.apply(
              taken.flatMap(([key, value]): SyncedOp[] =>
                store.get(key) === undefined ? [{ key, t: "set", value }] : [],
              ),
            );
          });
      }),
    close: stop,
    /** Every one, newest first, at its address on this computer. */
    list: (): OutsideLinkItem[] =>
      [...store.entries(PREFIX)]
        .flatMap(([key, value]) => {
          const parsed = LinkValueSchema.safeParse(value);
          return parsed.success
            ? [
                {
                  at: parsed.data.at,
                  id: key.slice(PREFIX.length),
                  url: addressHere(parsed.data.address, places),
                  ...(parsed.data.hosted ? { hosted: true as const } : {}),
                  ...(parsed.data.topic === undefined
                    ? {}
                    : { topic: parsed.data.topic }),
                },
              ]
            : [];
        })
        .toSorted((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)),
    /** Writes what the app renamed or moved where `where` says it went, at the place in the list it had. */
    move: (where: (hostPath: string) => string): Promise<void> =>
      store.exclusive(async () => {
        const moved = [...store.entries(PREFIX)].flatMap(([key, value]) => {
          const parsed = LinkValueSchema.safeParse(value);
          const url = parsed.data && addressHere(parsed.data.address, places);
          if (url === undefined || !/^file:/i.test(url)) {
            return [];
          }
          const went = movedHostAddress(url, where);
          return went === url
            ? []
            : [{ address: keptAddressOf(went, places), key, value }];
        });
        // Every old key goes first, so two that traded names are both kept.
        await store.apply([
          ...moved.map(({ key }): SyncedOp => ({ key, t: "del" })),
          ...moved.map(
            ({ address, value }): SyncedOp => ({
              key: keyOf(address),
              t: "set",
              value: { ...(value as object), address },
            }),
          ),
        ]);
      }),
    /** Takes one off the list. The file, folder or page is left as it is. */
    remove: (id: string): Promise<void> =>
      store.apply([{ key: `${PREFIX}${id}`, t: "del" }]),
  };
}

function keyOf(address: string): string {
  return `${PREFIX}${createHash("sha256").update(address).digest("hex").slice(0, 32)}`;
}

const KEPT_AGAINST = ["workspace", "home"] as const;

/** An address of this computer's as the store keeps it. */
export function keptAddressOf(url: string, places: LinkPlaces): string {
  const hostPath = hostPathOfFileUrl(url);
  if (hostPath === undefined) {
    return url;
  }
  for (const place of KEPT_AGAINST) {
    const below = relativeHostPath(places[place], hostPath);
    if (below !== null) {
      return `${place}:${below}`;
    }
  }
  return url;
}

/** A kept address as this computer opens it. */
export function addressHere(address: string, places: LinkPlaces): string {
  for (const place of KEPT_AGAINST) {
    if (address.startsWith(`${place}:`)) {
      const below = address.slice(place.length + 1);
      const url = fileUrlOf(joinHostPath(places[place], below));
      return below === "" || below.endsWith("/") ? withSlash(url) : url;
    }
  }
  return address;
}

const withSlash = (url: string) => (url.endsWith("/") ? url : `${url}/`);

/** What a stored value has that this build does not read. */
function unreadOf(value: unknown): object {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? omit(value as Record<string, unknown>, READ_FIELDS)
    : {};
}
