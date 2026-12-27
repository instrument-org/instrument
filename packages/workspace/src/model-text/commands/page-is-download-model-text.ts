/**
 * What an agent is told in place of a page it asked for at an address that
 * is a file to download: no page is kept, and the line of the download
 * itself follows (`pageDownloadsNote`).
 */
export function pageIsDownloadModelText(url: string): string {
  return `${url} is a file to download, so no tab opened for it.`;
}

/**
 * What an agent is told after a download's line where the page that was the
 * file had a tab it may have heard of.
 */
export function tabOfDownloadClosedModelText(tabId: string): string {
  return `Tab ${tabId} closed, since it had nothing else to show.`;
}
