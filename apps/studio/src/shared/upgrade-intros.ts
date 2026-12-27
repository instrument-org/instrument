/**
 * Introductions to a big change, each shown once on a computer whose launch
 * before this one ran a version older than `before`: the dialog and coach
 * marks of `client/components/upgrade-intro/`, one a launch at most. A new
 * install never sees one, since it has no earlier launch; setup introduces
 * the app instead, and asks for a text size itself.
 * `2.1.0-0` takes in 2.0.x and everything older and leaves out every 2.1.0
 * prerelease.
 */
export const UPGRADE_INTROS = [
  { before: "2.1.0-0", id: "tab-groups" },
  { before: "3.1.18-beta.1", id: "text-size" },
] as const satisfies readonly { before: string; id: string }[];

export type UpgradeIntroId = (typeof UPGRADE_INTROS)[number]["id"];
