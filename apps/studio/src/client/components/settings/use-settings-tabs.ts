import { featuresAtom } from "@/client/atoms/features";
import { type SettingsTab } from "@/client/atoms/settings-modal";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { rpcClient } from "@/client/rpc/client";
import { LABS_FEATURES } from "@/shared/features";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

/** A group of the Settings sidebar: its pages, under a small label where it has one. */
export type SettingsTabGroup = { label?: string; tabs: SettingsTab[] };

/**
 * The tabs Settings lists, in its sidebar's groups: the app itself and who
 * is logged in to it, what its chats work with, what it may reach and keeps
 * on this computer, and Computers while the `other_computers` flag is on and
 * a second computer or a phone uses the Instrument folder, then the build,
 * Labs while a flag is in it, and in developer mode Developer.
 */
export function useSettingsTabGroups(): SettingsTabGroup[] {
  const isDeveloperMode = useDeveloperMode();
  const otherComputers = useAtomValue(featuresAtom).other_computers === true;
  const { data: devices } = useQuery({
    ...rpcClient.workspace.devices.live.experimental_liveOptions(),
    enabled: otherComputers,
  });
  const hasOtherDevice =
    otherComputers && devices?.some((device) => !device.thisDevice) === true;

  return [
    { tabs: ["General", "Account"] },
    { label: "AI", tabs: ["Providers", "Apps", "Memory", "Skills"] },
    {
      label: "Data & privacy",
      tabs: [
        "Permissions",
        "Activity",
        "Storage",
        ...(hasOtherDevice ? (["Computers"] as const) : []),
      ],
    },
    {
      tabs: [
        "About",
        ...(LABS_FEATURES.length > 0 ? (["Labs"] as const) : []),
        ...(isDeveloperMode ? (["Developer"] as const) : []),
      ],
    },
  ];
}

/**
 * The tabs Settings lists, in its sidebar's order, which is also what the
 * command menu finds by name.
 */
export function useSettingsTabs(): SettingsTab[] {
  return useSettingsTabGroups().flatMap((group) => group.tabs);
}
