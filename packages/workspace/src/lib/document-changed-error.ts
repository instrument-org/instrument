/**
 * Refuses a command the CDP bridge judged against one document of a guest's
 * main frame where main has another loaded (`BrowserConfig.sendCommand`'s
 * `judged`). `documentUrl` is the one main has, which the bridge judges the
 * command against again.
 */
export class DocumentChangedError extends Error {
  readonly documentUrl: string | undefined;

  constructor(documentUrl: string | undefined) {
    super("The page loaded another document before the command reached it");
    this.name = "DocumentChangedError";
    this.documentUrl = documentUrl;
  }
}
