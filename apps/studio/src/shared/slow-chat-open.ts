import { z } from "zod";

/**
 * What a chat coming up goes through, in order: its screen first drawn, its
 * session known, its settings read, its last turns read.
 */
export const CHAT_OPEN_STEPS = [
  "mount",
  "session",
  "details",
  "turns",
] as const;

export type ChatOpenStep = (typeof CHAT_OPEN_STEPS)[number];

const Ms = z.number().int().nonnegative();

/**
 * A chat that took long to come up in an app window, as the window hands it
 * to main to log. Nothing in it says which chat it was.
 */
export const SlowChatOpenSchema = z.object({
  /** Since the press or key that asked for the chat, or since the window's tabs had it up where none did. */
  afterMs: Ms,
  /** The event that asked for it, where one had just come in. */
  by: z.enum(["click", "keydown", "pointerdown"]).optional(),
  /** Its turns were on screen, another tab took its place first, or neither yet. */
  outcome: z.enum(["left", "shown", "still"]),
  /** How long each part took, in order, as far as it got. */
  parts: z
    .array(
      z.object({
        ms: Ms,
        name: z.enum(["press", ...CHAT_OPEN_STEPS, "draw"]),
      }),
    )
    .max(CHAT_OPEN_STEPS.length + 2),
  /** What it was waiting for, where it was not shown. */
  waiting: z.enum([...CHAT_OPEN_STEPS, "draw"]).optional(),
});

export type SlowChatOpen = z.output<typeof SlowChatOpenSchema>;

/** The log line for one chat slow to come up. */
export function slowChatOpenLine({
  afterMs,
  by,
  outcome,
  parts,
  waiting,
}: SlowChatOpen) {
  const spent = parts.map(({ ms, name }) => `${name}=${ms}ms`).join(" ");
  return `Slow chat open: ${outcome} after=${afterMs}ms by=${by ?? "none"}${waiting === undefined ? "" : ` waiting=${waiting}`}${spent === "" ? "" : ` (${spent})`}`;
}
