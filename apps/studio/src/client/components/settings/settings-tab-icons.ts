import { type SettingsTab } from "@/client/atoms/settings-modal";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { CpuIcon } from "@phosphor-icons/react/Cpu";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { FadersHorizontalIcon } from "@phosphor-icons/react/FadersHorizontal";
import { FingerprintIcon } from "@phosphor-icons/react/Fingerprint";
import { HardDrivesIcon } from "@phosphor-icons/react/HardDrives";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { MicrophoneIcon } from "@phosphor-icons/react/Microphone";
import { QuestionIcon } from "@phosphor-icons/react/Question";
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
  Dictation: MicrophoneIcon,
  Support: QuestionIcon,
  Developer: WrenchIcon,
  General: FadersHorizontalIcon,
  Memory: FingerprintIcon,
  Permissions: ShieldCheckIcon,
  Providers: CpuIcon,
  Skills: CubeIcon,
  Storage: HardDrivesIcon,
  Account: UserCircleIcon,
  Activity: ClockCounterClockwiseIcon,
};
