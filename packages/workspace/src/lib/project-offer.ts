/**
 * The dismissal a chat's project offer is turned down with, whose `about` is
 * the project offered: a tab group in a project's well offers that project
 * to a chat of its filed under another or none (Studio's `ProjectOffer`).
 */
export function projectOfferKey(chat: string): string {
  return `project-offer/${chat}`;
}

/**
 * The project whose offer filing a chat turns down: the well of a tab group
 * the chat is in, when the chat is filed under any other project or none.
 * Whoever files a chat on purpose (the person's picker, the chat's agent)
 * has said where it goes, and the group would otherwise offer at once to
 * move it to its well, back out of the project just picked.
 *
 * `wells` are the projects of the tab groups the chat is in, and `readAs`
 * the project a folded-in second id stands for.
 */
export function offerFilingTurnsDown({
  filedUnder,
  readAs,
  wells,
}: {
  filedUnder: null | string;
  readAs: (project: string) => string;
  wells: readonly string[];
}): string | undefined {
  const filed = filedUnder === null ? undefined : readAs(filedUnder);
  return wells.map(readAs).find((well) => well !== filed);
}
