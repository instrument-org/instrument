import { z } from "zod";

import catalogSeed from "@instrument-org/directory/catalog-seed.json";
import {
  APP_SCRIPTS_FORMAT,
  AppScriptsSchema,
  scriptedApp,
} from "./app-scripts";
import { COMPUTER_SETTINGS_APPS } from "../computer-settings/apps";
import { MAC_APPS } from "./apps";
import { type MacAppDefinition } from "./tool";

const SeedSchema = z.object({ entries: z.array(z.unknown()) });

const SeedEntrySchema = z.object({
  description: z.string(),
  interfaces: z.array(z.unknown()),
  slug: z.string(),
});

const ScriptedInterfaceSchema = z.object({
  bundleId: z.string(),
  format: z.literal(APP_SCRIPTS_FORMAT),
  name: z.string(),
  scripts: AppScriptsSchema,
});

let scripted: MacAppDefinition[] | undefined;

/**
 * The Mac apps the directory this build ships has scripts for, each under
 * its entry's slug. Read from the built-in directory alone, never from one
 * our API served: a script runs outside the sandbox, so its text is only
 * ever what the build carries.
 */
export function scriptedApps(): readonly MacAppDefinition[] {
  scripted ??= SeedSchema.parse(catalogSeed).entries.flatMap((raw) => {
    const entry = SeedEntrySchema.safeParse(raw);
    if (!entry.success) {
      return [];
    }
    const { description, interfaces, slug } = entry.data;
    for (const each of interfaces) {
      const surface = ScriptedInterfaceSchema.safeParse(each);
      if (surface.success) {
        const { bundleId, name, scripts } = surface.data;
        return [scriptedApp({ bundleId, description, name, scripts, slug })];
      }
    }
    return [];
  });
  return scripted;
}

/**
 * Every bundled Mac app: the Mac's own (`MAC_APPS`), then the ones the
 * built-in directory has scripts for and the ones that change a computer's
 * settings, Windows' among them.
 */
export function bundledMacApps(): readonly MacAppDefinition[] {
  return [...MAC_APPS, ...scriptedApps(), ...COMPUTER_SETTINGS_APPS];
}

/** The bundled Mac app a server name names, if any. */
export function macAppNamed(server: string): MacAppDefinition | undefined {
  return bundledMacApps().find((app) => app.server === server);
}

/** The bundled Mac app for the Mac app a bundle id names, if any. */
export function macAppWithBundleId(
  bundleId: string,
): MacAppDefinition | undefined {
  return bundledMacApps().find((app) => app.bundleId === bundleId);
}
