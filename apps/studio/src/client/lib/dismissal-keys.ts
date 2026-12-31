import {
  imageOfferKey,
  projectOfferKey,
  skippedRunKey,
} from "@instrument-org/workspace/client";

/**
 * Every kind of dismissal, by the key its feature writes. A new thing that
 * shows until the person deals with it adds its kind here.
 */
export const dismissalKey = {
  /** An account stop announced, by `AccountStop.key`: announced once. */
  accountStop: (stop: string) => `account-stop/${stop}`,
  /** The start page's row offering to import bookmarks from another browser, closed: never offered again. */
  browserImport: "browser-import",
  /** Told that a tab closed with a draft in it keeps the draft: told once. */
  draftSaved: "draft-saved",
  /** Not now on the card for an image the agent could not make, by its call: settles that card alone. */
  imageOffer: imageOfferKey,
  /** The note that a Claude account runs on extra usage, by its connection, with the run (`extraUsageRun`) as `about`: hidden until the account's next run. */
  extraUsage: (connection: string) => `extra-usage/${connection}`,
  /** A newer-model offer set aside, by `offerKeyOf`. */
  modelOffer: (offer: string) => `model-offer/${offer}`,
  /** Not now, or a no to macOS's prompt, on the offer over the reply box to turn on notifications: never made again. */
  notificationsOffer: "notifications-offer",
  /** The 80% note for one limit of a Claude plan, by `PlanUsageWarning.key`, with its reset as `about`: hidden until the limit next reaches 80%. */
  planUsage: (limit: string) => `plan-usage/${limit}`,
  /** A project offer turned down in a chat, or by filing the chat under another project, with the project as `about`, so another project's is still made. */
  projectOffer: projectOfferKey,
  /** A scheduled chat's run that didn't finish, skipped, by its chat, with the time it is skipped through as `about`: the chat waits on the person again for a later one. */
  skippedRun: skippedRunKey,
  /** The starter note closed in a project's well, so a computer that lists Getting started later never shows it. */
  starterNote: (project: string) => `starter-note/${project}`,
  /** The note for the trial's last day, with the trial's end as `about`, so it holds for that trial alone. */
  trialEnding: "trial-ending",
  /** Got it on the coach mark for the chat that updates memories: shown once. */
  updateMemoriesIntro: "update-memories-intro",
  /** The 80% usage warning, with its period as `about`: hidden until the next period reaches 80% again. */
  usageWarning: "usage-warning",
} as const;
