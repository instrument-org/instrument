/**
 * The pane of Privacy & Security where the app is let into a Mac app, by
 * the app's name: Calendar, Contacts, Photos, Reminders and Music (Media &
 * Apple Music) have panes for their data, and any other app is controlled under Automation.
 */
export function privacyPaneForApp(
  name: string,
): "Automation" | "Calendars" | "Contacts" | "Media" | "Photos" | "Reminders" {
  switch (name.trim().toLowerCase()) {
    case "calendar":
      return "Calendars";
    case "contacts":
      return "Contacts";
    case "music":
      return "Media";
    case "photos":
      return "Photos";
    case "reminders":
      return "Reminders";
    default:
      return "Automation";
  }
}

/**
 * What macOS calls the app it asks about for one of the bundled Mac apps:
 * the Mac's settings are changed through System Events, which has them.
 */
export function macosNameOf(name: string): string {
  return name === "System Settings" ? "System Events" : name;
}

/** Each pane's name as System Settings shows it. */
const PANE_TITLES = {
  Automation: "Automation",
  Calendars: "Calendars",
  Contacts: "Contacts",
  Media: "Media & Apple Music",
  Photos: "Photos",
  Reminders: "Reminders",
} satisfies Record<ReturnType<typeof privacyPaneForApp>, string>;

// oxlint-disable studio/no-os-words -- a Mac app's permission shows only on a Mac
/**
 * What the app needs from macOS to use a Mac app, and where the person
 * turns it on: controlling the app under Automation, or access to its data
 * in the data's own pane.
 */
export function macAppPermission(name: string): {
  need: string;
  turnOn: string;
} {
  const pane = privacyPaneForApp(name);
  const asked = macosNameOf(name);
  return pane === "Automation"
    ? {
        need: `Instrument needs permission to control ${asked}`,
        turnOn: `Turn on ${asked} under Instrument in System Settings › Privacy & Security › Automation`,
      }
    : {
        need: `Instrument needs access to ${name}`,
        turnOn: `Turn on Instrument in System Settings › Privacy & Security › ${PANE_TITLES[pane]}`,
      };
}
// oxlint-enable studio/no-os-words
