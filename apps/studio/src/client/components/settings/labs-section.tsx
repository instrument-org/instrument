import { FeatureFlags } from "@/client/components/settings/developer-section";
import {
  SettingsPageBody,
  SettingsPageHead,
} from "@/client/components/settings/settings-layout";
import { LABS_FEATURES } from "@/shared/features";

/** The flags anyone may turn on, each a switch for this computer. */
export function LabsSection() {
  return (
    <SettingsPageBody>
      <SettingsPageHead title="Labs">
        {/* copy: jeremy */}
        Try experimental features before they’re released. They may change often
        or behave unexpectedly.
      </SettingsPageHead>
      <FeatureFlags flags={LABS_FEATURES} labs title="Features" />
    </SettingsPageBody>
  );
}
