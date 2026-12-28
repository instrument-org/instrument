/** How a phone's request to run a turn reached this computer. */
type PhoneRequestWay = "folder" | "key-value store";

/**
 * The log line saying when a turn a phone asked for reached this computer.
 * The request comes through the workspace's folder; beside it the phone sets
 * a value naming the same message in iCloud's key-value store. One wording
 * for both, so one search of the log pairs them by the message. The phone's
 * clock says when it asked and this computer's when it arrived, so only the
 * two arrivals compare exactly.
 */
export function phoneRequestLine({
  arrivedAt,
  askedAt,
  by,
  message,
}: {
  arrivedAt: Date;
  askedAt: Date;
  by: PhoneRequestWay;
  message: string;
}): string {
  return `Phone request ${message} by ${by}: asked ${askedAt.toISOString()}, arrived ${arrivedAt.toISOString()}, ${arrivedAt.getTime() - askedAt.getTime()} ms`;
}
