import { appKey, appsStore, localAppsStore } from "../../lib/apps/store";
import { AppSlugSchema } from "../../lib/apps/manifest";

type AppSeed = { guide?: string; name: string; setup: Record<string, unknown> };

/**
 * Puts an app in the apps store as a test needs it, setup and all, whether
 * or not this build reads the setup as a manifest.
 */
export async function seedApp(slug: string, app: AppSeed): Promise<void> {
  await seedApps({ [slug]: app });
}

/** Puts many apps in the apps store in one write, each under its slug. */
export async function seedApps(apps: Record<string, AppSeed>): Promise<void> {
  const store = await appsStore();
  await store.apply(
    Object.entries(apps).map(([slug, { guide = "", name, setup }]) => ({
      key: appKey(AppSlugSchema.parse(slug)),
      t: "set" as const,
      value: { guide, name, setup },
    })),
  );
}

/**
 * Takes every app and icon out of the apps store and this computer's own,
 * for a test that starts with none.
 */
export async function forgetApps(): Promise<void> {
  for (const store of [await appsStore(), await localAppsStore()]) {
    await store.apply(
      [...store.entries().keys()].map((key) => ({ key, t: "del" as const })),
    );
  }
}
