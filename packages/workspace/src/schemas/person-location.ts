import { z } from "zod";

/**
 * Where the person's computer is: its own position, where the system lets
 * the app have it, or an estimate, as the platform's `GET /location` reads
 * it from the internet address a request came from: each part only where the
 * lookup had it, coordinates rounded to a tenth of a degree (about 11 km). A
 * VPN or a phone's hotspot can put an estimate somewhere else.
 */
export const PersonLocationSchema = z.object({
  /** How far off the computer's own position may be; absent on an estimate. */
  accuracyMeters: z.number().positive().optional(),
  /**
   * An estimate where macOS has not been asked for the computer's own
   * position yet, which the person's yes on the card has it ask for.
   */
  canBeExact: z.literal(true).optional(),
  city: z.string().min(1).optional(),
  /** Two letters, as ISO 3166 names it: `PT`. */
  country: z.string().length(2).optional(),
  latitude: z.number().finite().optional(),
  longitude: z.number().finite().optional(),
  region: z.string().min(1).optional(),
  /** An IANA zone: `Europe/Lisbon`. */
  timezone: z.string().min(1).optional(),
});

export type PersonLocation = z.output<typeof PersonLocationSchema>;
