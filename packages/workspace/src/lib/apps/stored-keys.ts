import { z } from "zod";

import { type ModelAccess } from "../model-access/model-access";
import { keyStore } from "../model-access/key-store";
import { type StoredAppKey } from "./origin-bound";

const StoredKeySchema = z.looseObject({
  hosts: z.array(z.string()).optional(),
  origin: z.string().min(1),
  savedAt: z.number().optional(),
  value: z.string(),
});

const StoreSchema = z.object({
  // An app's keys, each a record of its own with the origin it was saved for:
  // it is sent nowhere else. An app's one key is under its slug; one of
  // several is under the slug, a slash, and the label its setup gives it,
  // which no slug holds. One with no origin can't be read, so its app asks
  // for a key again.
  credentials: z.record(z.string(), StoredKeySchema).default({}),
});

/**
 * The apps' keys, in the key file main seals. A key leaves the host only in a
 * request to the app: a window reads that one is saved, the day it was, and a
 * long key's last four characters (`shownAppKeys`).
 */
const STORE = keyStore<z.output<typeof StoreSchema>>({
  entries: { credentials: StoredKeySchema },
  fallback: () => ({ credentials: {} }),
  file: "app-credentials",
  log: {
    error: (...args: unknown[]) => {
      console.error("[app-keys]", ...args);
    },
  },
  parse: (json) => StoreSchema.parse(json),
});

/** Reads the apps' keys from their key file, through main; called once as the host starts. */
export async function loadAppKeys(
  keyFiles: ModelAccess["keyFiles"],
): Promise<void> {
  await STORE.load(keyFiles);
}

const nameOf = (slug: string, label: string | undefined) =>
  label === undefined ? slug : `${slug}/${label}`;

const isOf = (slug: string, name: string) =>
  name === slug || name.startsWith(`${slug}/`);

/** An app's keys as they are in memory. */
function keysOf(slug: string): StoredAppKey[] {
  return Object.entries(STORE.get("credentials")).flatMap(([name, key]) =>
    isOf(slug, name)
      ? [
          {
            ...key,
            ...(name === slug ? {} : { label: name.slice(slug.length + 1) }),
          },
        ]
      : [],
  );
}

/** An app's saved keys; fails where the file can't be read. */
export async function readAppKeys(slug: string): Promise<StoredAppKey[]> {
  await STORE.read("credentials");
  return keysOf(slug);
}

/** The slug of every app with a key here, one this build can't read included; fails where the file can't be read. */
export async function appsWithKeys(): Promise<string[]> {
  const names = await STORE.names("credentials");
  return names.map((name) => name.split("/", 1)[0] ?? name);
}

/**
 * Keeps the keys `change` makes of the app's stored ones, beside whatever
 * others it has. Settles once they are on disk.
 */
export async function saveAppKeys(
  slug: string,
  change: (stored: StoredAppKey[]) => StoredAppKey[],
): Promise<void> {
  await STORE.requireSavable();
  await STORE.set("credentials", {
    ...STORE.get("credentials"),
    ...Object.fromEntries(
      change(keysOf(slug)).map(({ label, ...stored }) => [
        nameOf(slug, label),
        stored,
      ]),
    ),
  });
}

/** Takes away every key of an app's, and fails where that wasn't saved, with the keys still there. */
export async function forgetAppKeys(slug: string): Promise<void> {
  await STORE.remove("credentials", (name) => isOf(slug, name));
}
