import { z } from "zod";

import { heldStore } from "./synced-store/held-stores";
import { withUnknownFieldsOf } from "./synced-store/synced-record";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * What the person dismissed, declined or was already shown, in a synced
 * store (`docs/architecture/synced-stores.md`), so an offer, note or notice
 * set aside on one computer stays set aside on every computer that shares
 * the workspace. A key per thing, named `<kind>/<id>` by whoever shows it
 * (`project-offer/<chat id>`, `image-offer/<part id>`), newest winning per key.
 *
 * Anything the app shows until the person deals with it keeps that here,
 * never in a computer's own state, unless it is about that computer alone
 * (its disk, its browser, what was found on it).
 */
export const DismissalSchema = z.object({
  /** What it was about, where the key alone does not say: the project offered, the period warned of. */
  about: z.string().optional(),
  /** When, in ms since the epoch. */
  at: z.number(),
});

export type Dismissal = z.output<typeof DismissalSchema>;

/** The running workspace's store of dismissals. */
function dismissalsStore() {
  const { deviceId, rootDir } = getWorkspaceConfig();
  return heldStore("dismissals", { device: deviceId, rootDir });
}

/** Every dismissal, by its key; a value this build cannot read is left out. */
export async function readDismissals(): Promise<Record<string, Dismissal>> {
  const store = await dismissalsStore();
  return Object.fromEntries(
    [...store.entries()].flatMap(([key, value]) => {
      const parsed = DismissalSchema.safeParse(value);
      return parsed.success ? [[key, parsed.data]] : [];
    }),
  );
}

/**
 * Writes dismissals by key, each keeping any field a newer build added to
 * the stored one. One that would change nothing writes nothing.
 */
export async function writeDismissals(
  dismissals: Record<string, Dismissal>,
): Promise<void> {
  const store = await dismissalsStore();
  await store.apply(
    Object.entries(dismissals).map(([key, dismissal]) => ({
      key,
      t: "set" as const,
      value: withUnknownFieldsOf(
        store.get(key),
        DismissalSchema.parse(dismissal),
        DismissalSchema.shape,
      ),
    })),
  );
}
