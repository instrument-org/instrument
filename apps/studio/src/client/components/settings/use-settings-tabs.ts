import { type SettingsTab } from "@/client/atoms/settings-modal";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";

/** A group of the Settings sidebar: its pages, under a small label where it has one. */
export type SettingsTabGroup = { label?: string; tabs: SettingsTab[] };

/**
 * The tabs Settings lists, in its sidebar's groups: the app itself and who
 * is logged in to it, what its chats work with, what it may reach and keeps
 * on this computer, then the build. In developer mode Developer too.
 */
export function useSettingsTabGroups(): SettingsTabGroup[] {
  const isDeveloperMode = useDeveloperMode();

  return [
    { tabs: ["General", "Dictation", "Account"] },
    { label: "AI", tabs: ["Providers", "Apps", "Memory", "Skills"] },
    { label: "Data & privacy", tabs: ["Permissions", "Activity", "Storage"] },
    { tabs: ["About", ...(isDeveloperMode ? (["Developer"] as const) : [])] },
  ];
}

/**
 * The tabs Settings lists, in its sidebar's order, which is also what the
 * command menu finds by name.
 */
export function useSettingsTabs(): SettingsTab[] {
  return useSettingsTabGroups().flatMap((group) => group.tabs);
}
