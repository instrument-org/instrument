import { BatteryChargingIcon } from "@phosphor-icons/react/BatteryCharging";
import { FolderIcon } from "@phosphor-icons/react/Folder";
import { MonitorIcon } from "@phosphor-icons/react/Monitor";
import { MoonIcon } from "@phosphor-icons/react/Moon";
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { RectangleIcon } from "@phosphor-icons/react/Rectangle";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { type Icon } from "@phosphor-icons/react";

import { PageSection } from "./page-section";

/** The icons the directory's `offers` name, by Phosphor's own names for them. */
const ICONS = new Map<string, Icon>([
  ["battery-charging", BatteryChargingIcon],
  ["folder", FolderIcon],
  ["monitor", MonitorIcon],
  ["moon", MoonIcon],
  ["printer", PrinterIcon],
  ["rectangle", RectangleIcon],
  ["speaker-high", SpeakerHighIcon],
]);

/** The kinds of thing a person can ask for with an app, as its directory entry lists them. */
export function AppOffers({
  kinds,
  title,
}: {
  kinds: readonly { icon: string; line: string; name: string }[];
  title: string;
}) {
  return (
    <div className="mt-8">
      <PageSection title={title}>
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {kinds.map(({ icon, line, name }) => {
            // An entry served to a build from before its icon still lists it.
            const KindIcon = ICONS.get(icon) ?? SparkleIcon;
            return (
              <li className="flex items-center gap-3 px-4 py-2.5" key={name}>
                <KindIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-[13px] leading-5 font-medium">{name}</p>
                  <p className="text-[13px] leading-5 text-muted-foreground">
                    {line}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </PageSection>
    </div>
  );
}
