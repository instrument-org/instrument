import { z } from "zod";

import {
  isPrivateWindowContents,
  windowFetch,
} from "@/electron-main/browser-view/private-browsing";
import { readSkillHints } from "@/electron-main/browser-view/skill-hints";
import { siteSkillsAt, skillOfferAt } from "@/electron-main/lib/skill-offers";
import { base } from "@/electron-main/rpc/base";
import { type SkillOffer } from "@/shared/skill-sources";

const SkillOfferSchema = z.object({
  from: z.string(),
  skills: z
    .array(
      z.object({
        description: z.string().optional(),
        name: z.string(),
        source: z.string(),
      }),
    )
    .optional(),
  source: z.string(),
}) satisfies z.ZodType<SkillOffer>;

/**
 * The skills the page at an address offers to add, for the strip over it:
 * the ones its address or a GitHub folder's file list names, or the ones an
 * install command or a link on it names.
 */
const at = base
  .input(z.object({ url: z.string() }))
  .output(SkillOfferSchema.nullable())
  .handler(
    async ({ context, input }) =>
      (await skillOfferAt(
        input.url,
        () => readSkillHints(input.url),
        windowFetch(isPrivateWindowContents(context.webContentsId)),
      )) ?? null,
  );

/** The skills a site publishes in its `.well-known` skills index, for its site card. */
const ofSite = base
  .input(z.object({ url: z.string() }))
  .output(SkillOfferSchema.nullable())
  .handler(
    async ({ context, input }) =>
      (await siteSkillsAt(
        input.url,
        windowFetch(isPrivateWindowContents(context.webContentsId)),
      )) ?? null,
  );

export const skillOffers = { at, ofSite };
