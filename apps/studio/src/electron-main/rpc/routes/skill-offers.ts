import { net } from "electron";
import { z } from "zod";

import { readSkillHints } from "@/electron-main/browser-view/skill-hints";
import { siteSkillsAt, skillOfferAt } from "@/electron-main/lib/skill-offers";
import { base } from "@/electron-main/rpc/base";

const SkillOfferSchema = z.object({
  from: z.string(),
  skills: z.array(
    z.object({
      description: z.string(),
      digest: z.string().optional(),
      name: z.string(),
      source: z.string(),
    }),
  ),
});

/**
 * The skills the page at an address offers to add, for the strip over it:
 * the ones its address names, or the ones an install command or a link on
 * it names, each confirmed by reading its SKILL.md.
 */
const at = base
  .input(z.object({ url: z.string() }))
  .output(SkillOfferSchema.nullable())
  .handler(
    async ({ input }) =>
      (await skillOfferAt(
        input.url,
        () => readSkillHints(input.url),
        (url, init) => net.fetch(url, init),
      )) ?? null,
  );

/** The skills a site publishes in its `.well-known` skills index, for its site card. */
const ofSite = base
  .input(z.object({ url: z.string() }))
  .output(SkillOfferSchema.nullable())
  .handler(
    async ({ input }) =>
      (await siteSkillsAt(input.url, (url, init) => net.fetch(url, init))) ??
      null,
  );

export const skillOffers = { at, ofSite };
