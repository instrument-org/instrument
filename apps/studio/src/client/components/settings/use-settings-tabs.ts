import { featuresAtom } from "@/client/atoms/features";
import { type SettingsTab } from "@/client/atoms/settings-modal";
import { isDeveloperFeature } from "@/client/components/settings/settings-index";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { rpcClient } from "@/client/rpc/client";
import { FeatureNameSchema, LABS_FEATURES } from "@/shared/features";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

/** A group of the Settings sidebar: its pages, under a small label where it has one. */
export type SettingsTabGroup = { label?: string; tabs: SettingsTab[] };

/**
 * The tabs Settings lists, in its sidebar's groups: the app itself and who
 * is signed in to it, what its chats work with, what it may reach and keeps
 * on this computer, and Computers while the `other_computers` flag is on and
 * a second computer uses the Instrument folder, then the build,
 * Labs while a flag is in it, and Developer in developer mode or while one
 * of its flags is on, so what a flag added can always be turned off.
 */
export function useSettingsTabGroups(): SettingsTabGroup[] {
  const isDeveloperMode = useDeveloperMode();
  const features = useAtomValue(featuresAtom);
  const otherComputers = features.other_computers === true;
  const hasDeveloperFlagOn = FeatureNameSchema.options.some(
    (name) => features[name] && isDeveloperFeature(name),
  );
  const { data: devices } = useQuery({
    ...rpcClient.workspace.devices.live.experimental_liveOptions(),
    enabled: otherComputers,
  });
  const hasOtherComputer =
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
        ...(hasOtherComputer ? (["Computers"] as const) : []),
      ],
    },
    {
      tabs: [
        "About",
        ...(LABS_FEATURES.length > 0 ? (["Labs"] as const) : []),
        ...(isDeveloperMode || hasDeveloperFlagOn
          ? (["Developer"] as const)
          : []),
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
