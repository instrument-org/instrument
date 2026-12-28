/** A run time as the agent's commands print it, in the schedule's zone: "Mon, Jan 4, 2027, 9:00 AM CST". */
export function runTimeWords(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone,
    timeZoneName: "short",
    weekday: "short",
    year: "numeric",
  }).format(new Date(ms));
}
