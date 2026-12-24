import { displayLocale } from "./display-locale";

// Each formats through the date rather than a formatter kept for the window's
// life, which would go on writing the time zone the computer started in.

/** "3:40 PM", or "15:40" where the region writes it so. */
export function timeOfDay(at: Date | number): string {
  return new Date(at).toLocaleTimeString(displayLocale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "Thursday", or "Thu". */
export function weekday(at: Date | number, width: "long" | "short"): string {
  return new Date(at).toLocaleDateString(displayLocale, { weekday: width });
}

/** "Dec 24", with the year where it is not the one `now` is in. */
export function dayOfYear(
  at: Date | number,
  now: Date | number,
  options: { month?: "long" | "short"; weekday?: "short" } = {},
): string {
  const date = new Date(at);
  return date.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: options.month ?? "short",
    weekday: options.weekday,
    year:
      date.getFullYear() === new Date(now).getFullYear()
        ? undefined
        : "numeric",
  });
}
