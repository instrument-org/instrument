import { type ConnectionDrop } from "../../schemas/connection-drop";

/**
 * The sentence a failed call's result ends with when this computer had no
 * connection while it ran, so the agent puts the failure on the connection
 * rather than the site, and knows whether trying again can work.
 */
export function connectionDropLine(drops: readonly ConnectionDrop[]): string {
  const last = drops.at(-1);
  if (!last) {
    return "";
  }
  if (last.end === undefined) {
    return `This computer has had no network connection since ${clockTime(last.start)}, so nothing online can be reached until it comes back.`;
  }
  const spans = drops.map(
    (drop) =>
      `${clockTime(drop.start)} to ${clockTime(drop.end ?? drop.start)}`,
  );
  return `This computer had no network connection from ${new Intl.ListFormat("en", { type: "conjunction" }).format(spans)}, while this ran; it is back now, so trying again can work.`;
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}
