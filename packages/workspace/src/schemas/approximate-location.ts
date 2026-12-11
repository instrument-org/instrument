import { z } from "zod";

/**
 * Where the person's computer is, roughly, as the platform's `GET /location`
 * reads it from the internet address a request came from: each part only
 * where the lookup had it, coordinates rounded to a tenth of a degree
 * (about 11 km). A VPN or a phone's hotspot can put it somewhere else.
 */
export const ApproximateLocationSchema = z.object({
  city: z.string().min(1).optional(),
  /** Two letters, as ISO 3166 names it: `PT`. */
  country: z.string().length(2).optional(),
  latitude: z.number().finite().optional(),
  longitude: z.number().finite().optional(),
  region: z.string().min(1).optional(),
  /** An IANA zone: `Europe/Lisbon`. */
  timezone: z.string().min(1).optional(),
});

export type ApproximateLocation = z.output<typeof ApproximateLocationSchema>;
