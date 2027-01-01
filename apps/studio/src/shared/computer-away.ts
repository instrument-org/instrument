import { APP_NAME } from "@instrument-org/shared";

/** What keeps another of the person's computers from running a schedule: "Instrument is closed on Nora’s iMac". */
export function awayLine({
  away,
  name,
}: {
  away: "asleep" | "closed";
  name: string;
}): string {
  if (away === "closed") {
    return `${APP_NAME} is closed on ${name}`;
  }
  // The words for a computer with no name of its own open the line.
  return `${name.replace(/^another/, "Another")} is asleep`;
}
