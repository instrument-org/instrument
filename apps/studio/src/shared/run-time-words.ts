/**
 * A scheduled chat's run time as the app says it: "today at 8:00 AM",
 * "tomorrow at 8:00 AM", else "Thu, Dec 17 at 8:00 AM", in this computer's
 * own time.
 */
export function runTimeWords(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) {
    return `today at ${time}`;
  }
  if (day(at) === day(now + 24 * 60 * 60 * 1000)) {
    return `tomorrow at ${time}`;
  }
  const date = new Date(at).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    weekday: "short",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" }),
  });
  return `${date} at ${time}`;
}
