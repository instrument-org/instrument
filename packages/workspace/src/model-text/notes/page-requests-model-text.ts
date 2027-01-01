import { MAX_NAMED_REQUESTS } from "../../lib/page-requests";

/**
 * The line a read of the page ends with when requests an earlier command
 * started had failed. Fixed words, and each request as `pageRequestName`
 * bounds it: nothing the site sent back is in it.
 */
export function failedRequestsModelNote(
  requests: readonly { name: string; status: number | undefined }[],
): string {
  return `Failed after your last change: ${named(
    requests.map(({ name, status }) => `${name} (${status ?? "no response"})`),
  )}.\n`;
}

/** The line a read of the page ends with when requests an earlier command started were still loading as it ran. */
export function loadingRequestsModelNote(names: readonly string[]): string {
  return `Still loading when you last read the page: ${named(names)}. What ${names.length === 1 ? "it brings" : "they bring"} may be missing from that read: \`agent-browser wait --text '<what you expect>'\`, then read again.\n`;
}

function named(names: readonly string[]): string {
  const more = names.length - MAX_NAMED_REQUESTS;
  return `${names.slice(0, MAX_NAMED_REQUESTS).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
