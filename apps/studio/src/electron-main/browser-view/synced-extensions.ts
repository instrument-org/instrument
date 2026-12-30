import { type ExtensionElsewhere } from "@/shared/browser-extensions";
import { type DeviceId } from "@instrument-org/workspace/device";
import {
  type SyncedOp,
  type SyncedStore,
  withUnknownFieldsOf,
} from "@instrument-org/workspace/synced-stores";
import { z } from "zod";

/**
 * Which extensions each of the person's computers has, in the workspace's
 * `extensions` synced store: a key per extension per computer,
 * `installed/<device>/<extension id>`, which only that computer writes, with
 * what it takes to name the extension and add it on another. A computer
 * deletes its own key as the person removes the extension there, which says
 * nothing of the others', and the deletion is how it knows not to offer the
 * extension again. What an extension stores, its settings and its sign-ins
 * are in the browser's profile and never here.
 */
const PREFIX = "installed/";

/**
 * An extension as a computer lists it. One from anywhere but the store
 * (`from`) can't be added by its id, so none is written, and one a later
 * build writes is passed over.
 */
const InstalledSchema = z.object({
  from: z.literal("chrome-web-store"),
  /** A small picture, as a data URL, since the store has none to fetch by id. */
  icon: z.string().startsWith("data:image/").nullable().catch(null),
  name: z.string().min(1),
});

/** What this computer says of an extension it has. */
export type InstalledExtension = z.output<typeof InstalledSchema>;

function ownPrefix(device: DeviceId): string {
  return `${PREFIX}${device}/`;
}

/**
 * Makes this computer's keys say what is installed on it. `installed` has
 * every extension here by id, with nothing for one that is not to be listed
 * or could not be read, whose key stays as it is. A key for an extension that
 * is not here goes, unless `isLost` says it went some other way than the
 * person removing it. A key that says the same already is not written again.
 */
export async function writeInstalledExtensions(
  store: SyncedStore,
  device: DeviceId,
  {
    installed,
    isLost,
  }: {
    installed: ReadonlyMap<string, InstalledExtension | null>;
    isLost: (id: string) => boolean;
  },
): Promise<void> {
  const prefix = ownPrefix(device);
  const ops: SyncedOp[] = [];
  for (const [id, extension] of installed) {
    if (extension) {
      const key = prefix + id;
      ops.push({
        key,
        t: "set",
        value: withUnknownFieldsOf(
          store.get(key),
          extension,
          InstalledSchema.shape,
        ),
      });
    }
  }
  for (const key of store.entries(prefix).keys()) {
    const id = key.slice(prefix.length);
    if (!installed.has(id) && !isLost(id)) {
      ops.push({ key, t: "del" });
    }
  }
  await store.apply(ops);
}

/**
 * The extensions on the person's other computers that are not here, once
 * each, by name, leaving out any the person removed from this computer.
 */
export function extensionsElsewhere(
  store: SyncedStore,
  device: DeviceId,
  isInstalled: (id: string) => boolean,
): ExtensionElsewhere[] {
  const own = ownPrefix(device);
  const elsewhere = new Map<string, ExtensionElsewhere>();
  for (const [key, value] of store.entries(PREFIX)) {
    const id = key.slice(key.lastIndexOf("/") + 1);
    const wasRemovedHere =
      store.get(own + id) === undefined &&
      store.deletedAt(own + id) !== undefined;
    const parsed = InstalledSchema.safeParse(value);
    if (
      parsed.success &&
      !key.startsWith(own) &&
      !isInstalled(id) &&
      !wasRemovedHere &&
      !elsewhere.has(id)
    ) {
      const { icon, name } = parsed.data;
      elsewhere.set(id, { icon, id, name });
    }
  }
  return [...elsewhere.values()].toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
}
