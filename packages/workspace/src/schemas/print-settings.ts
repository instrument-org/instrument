import { z } from "zod";

/**
 * What a print is set to, as `instrument printers print` takes it and the
 * print card changes it: the same settings make the same pages, so the job
 * the card sends is the one its pictures show.
 */
export const PrintSettingsSchema = z.object({
  copies: z.number().int().min(1).max(100),
  /** printable-area cuts each page to what the printer prints on, for true size; none sends it whole. */
  fit: z.enum(["printable-area", "none"]).optional(),
  /** Which pages, as 1, 1-3 or 1,3-4; all when absent. */
  pages: z.string().optional(),
  /** The paper as the printer names it; the printer's default when absent. */
  paper: z.string().optional(),
  /** The printer's queue name. */
  printer: z.string(),
  /** One-sided, or two-sided flipped on the long or short edge; the printer's default when absent. */
  sides: z.enum(["one", "long", "short"]).optional(),
});

export type PrintSettings = z.output<typeof PrintSettingsSchema>;
