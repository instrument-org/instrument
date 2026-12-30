import { type WorkspaceAppsConfig } from "../../types";
import {
  isProjectIconName,
  PROJECT_COLORS,
  PROJECT_HUES,
} from "@instrument-org/shared/project-marks";
import { z } from "zod";

import { type SyncedOp } from "../synced-store/synced-record";
import { type SyncedStore } from "../synced-store/synced-store";
import { accountLabel } from "./account";
import { splitWay } from "./app-ways";
import { catalogEntryForApp } from "./catalog";
import { checkAppIcon, type IconFileName } from "./icon";
import { type AppSlug } from "./manifest";
import {
  ACCOUNT_LOOK_PREFIX,
  ACCOUNT_PICTURE_PREFIX,
  appKey,
  type AppInfo,
  type AppStores,
  appStores,
  holding,
  listApps,
} from "./store";

/**
 * How the person tells one account of a service from another: a name of their
 * own for it ("Harbor Desk") and a mark on the app's icon, a picture, an icon
 * or an emoji. Each account is an app of its own, so its look is a key beside
 * the app's, `account/<slug>`, and a picture's bytes one more,
 * `account-picture/<slug>`, which a rename never writes again. A build that
 * knows neither leaves both alone, and shows the account as it did.
 *
 * A Google account is one account in Gmail, Calendar and the rest, so where
 * an app of Google's says which it is signed in to, its look is kept under
 * the account's email (`account/google:<email>`) and every app of it shows
 * the same.
 */

const MarkSchema = z.discriminatedUnion("type", [
  /** The app's plain icon, chosen over the picture it would have on its own. */
  z.object({ type: z.literal("none") }),
  z.object({ emoji: z.string().min(1), type: z.literal("emoji") }),
  z.object({
    color: z.string(),
    icon: z.string(),
    type: z.literal("icon"),
  }),
  /** The picture kept under `account-picture/`. */
  z.object({ type: z.literal("picture") }),
]);

/** Loose, so what a newer build adds goes back out as it came in. */
const LookSchema = z.looseObject({
  // A mark a newer build has and this one does not reads as none chosen.
  mark: MarkSchema.optional().catch(undefined),
  name: z.string().min(1).optional().catch(undefined),
});

const PictureSchema = z.object({
  /** The picture's bytes, base64. */
  data: z.string().min(1),
  fileName: z.enum(["icon.svg", "icon.png"]),
});

type AccountMark = z.output<typeof MarkSchema>;

export interface AccountLook {
  /** What the person chose; with none, the app shows what it can find. */
  mark?: AccountMark;
  name?: string;
  picture?: { bytes: Uint8Array; fileName: IconFileName };
}

/** What a change to an account's look says; a field left out stays as it was. */
export interface AccountLookChange {
  /** Null goes back to what the app finds for itself. */
  mark?:
    | null
    | { bytes: Uint8Array; type: "picture" }
    | { emoji: string; type: "emoji" }
    | { icon: string; type: "icon" }
    | { type: "none" };
  /** Null goes back to the account's own name at the service. */
  name?: null | string;
}

/** The longest name an account can be given. */
export const ACCOUNT_NAME_MAX_LENGTH = 60;
/** It is drawn at 20px at most, so far less than an app's own icon will do. */
const MIN_PICTURE_SIZE = 32;
/** Every computer keeps it, and it is never drawn large. */
const MAX_PICTURE_BYTES = 256 * 1024;

/** A look `setAccountLook` turns down, with the words saying why. */
export class AccountLookRefused extends Error {}

type AccountApp = Pick<AppInfo, "manifest" | "slug">;

/** What one account's look is kept under, the first of these that has one. */
function lookIds(app: AccountApp, label: string | undefined): string[] {
  const own = splitWay(app.slug).app;
  const email = label?.trim().toLowerCase();
  return email?.includes("@") === true &&
    catalogEntryForApp(app.slug, app.manifest)?.family === "google"
    ? [`google:${email}`, own]
    : [own];
}

/** The store an account's look is in: its app's, or the workspace's for one several apps share. */
function storeOf(stores: AppStores, id: string): SyncedStore {
  return id.startsWith("google:")
    ? stores.workspace
    : (holding(stores, id) ?? stores.workspace);
}

function readLook(stores: AppStores, id: string): AccountLook | undefined {
  const store = storeOf(stores, id);
  const key = `${ACCOUNT_LOOK_PREFIX}${id}`;
  // One left by a build that removed the app without knowing of it is not the
  // look of an app set up under the slug since.
  const removed = stores.workspace.deletedAt(appKey(id));
  const changed = store.changedAt(key);
  if (removed !== undefined && changed !== undefined && changed <= removed) {
    return undefined;
  }
  const parsed = LookSchema.safeParse(store.get(key));
  if (!parsed.success) {
    return undefined;
  }
  const { mark, name } = parsed.data;
  const picture =
    mark?.type === "picture"
      ? PictureSchema.safeParse(store.get(`${ACCOUNT_PICTURE_PREFIX}${id}`))
          .data
      : undefined;
  return {
    // A picture not here yet, still on its way from another computer, leaves
    // the account with what it would show on its own.
    ...(mark !== undefined &&
      (mark.type !== "picture" || picture !== undefined) && { mark }),
    ...(name !== undefined && { name }),
    ...(picture !== undefined && {
      picture: {
        bytes: Buffer.from(picture.data, "base64"),
        fileName: picture.fileName,
      },
    }),
  };
}

/** Every app's look that has one, by slug. */
export async function accountLooks(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  present: readonly AppInfo[],
): Promise<Map<string, AccountLook>> {
  const stores = await appStores();
  const connections = await apps.connections.list();
  return new Map(
    present.flatMap((app) => {
      const ids = lookIds(app, accountLabel(app, connections[app.slug]));
      for (const id of ids) {
        const look = readLook(stores, id);
        if (look !== undefined) {
          return [[app.slug, look] as const];
        }
      }
      return [];
    }),
  );
}

/** The color of the next icon mark: the first of the deep ones no account wears, so nobody picks one. */
export function nextIconColor(looks: Iterable<AccountLook>): string {
  const worn = new Set(
    [...looks].flatMap(({ mark }) =>
      mark?.type === "icon" ? [mark.color] : [],
    ),
  );
  const deep = PROJECT_COLORS.slice(PROJECT_HUES);
  return (
    deep.find((color) => !worn.has(color)) ??
    deep[worn.size % deep.length] ??
    "#007fc3"
  );
}

/** Changes how the account an app is signed in to looks, everywhere it is named. */
export async function setAccountLook(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: AppSlug,
  change: AccountLookChange,
): Promise<void> {
  const { apps: present } = await listApps();
  const app = present.find((each) => each.slug === splitWay(slug).app);
  if (app === undefined) {
    throw new AccountLookRefused(`No app is "${slug}".`);
  }
  const looks = await accountLooks(apps, present);
  const { connections } = apps;
  const label = accountLabel(app, await connections.get(app.slug));
  const id = lookIds(app, label)[0] ?? app.slug;
  const current = looks.get(app.slug);
  const next = nextLook({
    change,
    color: () =>
      current?.mark?.type === "icon"
        ? current.mark.color
        : nextIconColor(looks.values()),
    current,
  });
  const store = storeOf(await appStores(), id);
  const key = `${ACCOUNT_LOOK_PREFIX}${id}`;
  const pictureKey = `${ACCOUNT_PICTURE_PREFIX}${id}`;
  await store.exclusive(async () => {
    await store.caughtUp();
    const kept = LookSchema.safeParse(store.get(key)).data ?? {};
    const { mark: _mark, name: _name, ...others } = kept;
    // Past the app's removal by any computer's clock, or it would not count.
    const removed = (await appStores()).workspace
      .deletedAt(appKey(id))
      ?.getTime();
    const at = Math.max(
      Date.now(),
      ...(removed === undefined ? [] : [removed + 1]),
    );
    const { picture } = next;
    const ops: SyncedOp[] = [
      ...(picture === undefined
        ? store.get(pictureKey) === undefined
          ? []
          : [{ key: pictureKey, t: "del" as const }]
        : [
            {
              at,
              key: pictureKey,
              t: "set" as const,
              value: {
                data: Buffer.from(picture.bytes).toString("base64"),
                fileName: picture.fileName,
              },
            },
          ]),
      {
        at,
        key,
        t: "set",
        value: {
          ...others,
          ...(next.mark !== undefined && { mark: next.mark }),
          ...(next.name !== undefined && { name: next.name }),
        },
      },
    ];
    await store.apply(ops);
  });
}

/**
 * Forgets the look an app about to be removed shares with the account's
 * other apps, where it is the last of them. Its own goes with it (`removeApp`).
 */
export async function forgetSharedLook(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: AppSlug,
): Promise<void> {
  const { apps: present } = await listApps();
  const connections = await apps.connections.list();
  const sharedBy = (app: AppInfo) =>
    lookIds(app, accountLabel(app, connections[app.slug])).find((id) =>
      id.startsWith("google:"),
    );
  const app = present.find((each) => each.slug === slug);
  const shared = app && sharedBy(app);
  if (
    shared === undefined ||
    present.some((each) => each.slug !== slug && sharedBy(each) === shared)
  ) {
    return;
  }
  const { workspace } = await appStores();
  await workspace.exclusive(async () => {
    await workspace.caughtUp();
    await workspace.apply(
      [ACCOUNT_LOOK_PREFIX, ACCOUNT_PICTURE_PREFIX]
        .map((prefix) => `${prefix}${shared}`)
        .filter((key) => workspace.get(key) !== undefined)
        .map((key) => ({ key, t: "del" as const })),
    );
  });
}

function nextLook({
  change,
  color,
  current = {},
}: {
  change: AccountLookChange;
  color: () => string;
  current?: AccountLook;
}): AccountLook {
  const name =
    change.name === undefined
      ? current.name
      : (tidyName(change.name) ?? undefined);
  const named = name === undefined ? {} : { name };
  const { mark } = change;
  if (mark === undefined) {
    return {
      ...(current.mark && { mark: current.mark }),
      ...(current.picture && { picture: current.picture }),
      ...named,
    };
  }
  if (mark === null) {
    return named;
  }
  switch (mark.type) {
    case "emoji": {
      return { ...named, mark };
    }
    case "icon": {
      if (!isProjectIconName(mark.icon)) {
        throw new AccountLookRefused(
          `"${mark.icon}" is not one of the app's icons.`,
        );
      }
      return { ...named, mark: { ...mark, color: color() } };
    }
    case "none": {
      return { ...named, mark };
    }
    case "picture": {
      const checked = checkAppIcon(mark.bytes, {
        maxBytes: MAX_PICTURE_BYTES,
        minSize: MIN_PICTURE_SIZE,
      });
      if ("error" in checked) {
        throw new AccountLookRefused(checked.error);
      }
      return {
        ...named,
        mark: { type: "picture" },
        picture: {
          bytes: Buffer.from(mark.bytes),
          fileName: checked.fileName,
        },
      };
    }
  }
}

function tidyName(raw: null | string): string | undefined {
  const name = (raw ?? "")
    // eslint-disable-next-line no-control-regex -- control characters are what the pattern replaces
    .replaceAll(/[\u0000-\u001F\u007F]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (name.length > ACCOUNT_NAME_MAX_LENGTH) {
    throw new AccountLookRefused(
      `An account’s name can be at most ${ACCOUNT_NAME_MAX_LENGTH.toString()} characters.`,
    );
  }
  return name === "" ? undefined : name;
}

/** Hosts whose addresses belong to anyone, so their site's icon says nothing about an account there. */
const PERSONAL_MAIL: ReadonlySet<string> = new Set([
  "aol.com",
  "duck.com",
  "fastmail.com",
  "gmail.com",
  "gmx.com",
  "gmx.de",
  "googlemail.com",
  "hey.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "mac.com",
  "mail.com",
  "me.com",
  "msn.com",
  "outlook.com",
  "pm.me",
  "proton.me",
  "protonmail.com",
  "qq.com",
  "web.de",
  "yahoo.co.uk",
  "yahoo.com",
  "yandex.ru",
  "zoho.com",
]);

/**
 * Where an account nobody gave a mark finds one: a picture the service has at
 * an address of the account's own (`accountPicture`), or the site of the
 * company its email is at.
 */
export function accountPictureSource(
  app: AccountApp,
  label: string | undefined,
): undefined | { picture: string } | { site: string } {
  const account = label?.trim() ?? "";
  const template = catalogEntryForApp(app.slug, app.manifest)?.accountPicture;
  if (template !== undefined && /^[\w-]+$/.test(account)) {
    return { picture: template.replace("{account}", account) };
  }
  const domain = /^[^\s@]+@([a-z\d-]+(?:\.[a-z\d-]+)+)$/i
    .exec(account)?.[1]
    ?.toLowerCase();
  return domain === undefined || PERSONAL_MAIL.has(domain)
    ? undefined
    : { site: `https://${domain}` };
}
