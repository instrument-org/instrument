import { type Sleep } from "../../lib/awake-clock";

/**
 * The sentence a note reporting a span adds when this computer slept in it,
 * so a time the agent reads beside a clock still adds up; empty when it did
 * not. Leads with a space, to follow a sentence.
 */
export function sleptLine(slept: readonly Sleep[] | undefined): string {
  if (!slept || slept.length === 0) {
    return "";
  }
  const spans = slept.map(
    (sleep) => `${clockTime(sleep.start)} to ${clockTime(sleep.end)}`,
  );
  return ` This computer was asleep from ${new Intl.ListFormat("en", { type: "conjunction" }).format(spans)}; that time is not counted.`;
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}
