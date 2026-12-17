import { type SettingsTab } from "@/client/atoms/settings-modal";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { CpuIcon } from "@phosphor-icons/react/Cpu";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { DevicesIcon } from "@phosphor-icons/react/Devices";
import { FadersHorizontalIcon } from "@phosphor-icons/react/FadersHorizontal";
import { FlaskIcon } from "@phosphor-icons/react/Flask";
import { FingerprintIcon } from "@phosphor-icons/react/Fingerprint";
import { HardDrivesIcon } from "@phosphor-icons/react/HardDrives";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { ShapesIcon } from "@phosphor-icons/react/Shapes";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { UserCircleIcon } from "@phosphor-icons/react/UserCircle";
import { WrenchIcon } from "@phosphor-icons/react/Wrench";
import { type ComponentType } from "react";

/**
 * Each Settings page's icon, shown on its row in the Settings sidebar and on
 * a link to the page or to a setting on it.
 */
export const SETTINGS_TAB_ICONS: Record<
  SettingsTab,
  ComponentType<{ className?: string }>
> = {
  About: InfoIcon,
  Apps: ShapesIcon,
  Computers: DevicesIcon,
  Developer: WrenchIcon,
  General: FadersHorizontalIcon,
  Labs: FlaskIcon,
  Memory: FingerprintIcon,
  Permissions: ShieldCheckIcon,
  Providers: CpuIcon,
  Skills: CubeIcon,
  Storage: HardDrivesIcon,
  Account: UserCircleIcon,
  Activity: ClockCounterClockwiseIcon,
};
