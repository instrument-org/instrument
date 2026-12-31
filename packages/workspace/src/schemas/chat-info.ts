import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway";
import { z } from "zod";

import { ChatIdSchema } from "./chat-id";
import { DeviceIdSchema } from "./device-id";

/**
 * What a chat's record says about it: its title (from its session's row),
 * when it was made and last worked in, and the model its sessions run on.
 */
export const ChatInfoSchema = z.object({
  /**
   * The computer the person picked on this one for the chat's messages;
   * `null` for this one, absent until they first picked one here.
   */
  computer: DeviceIdSchema.nullable().optional(),
  createdAt: z.date(),
  id: ChatIdSchema,
  /** What the person chose for that model, absent on its defaults. */
  modelChoice: ModelChoiceSchema.optional(),
  // The model the chat's sessions run on, absent until the composer first
  // sends with one. See chatModelURI.
  modelURI: AIGatewayModelURI.Schema.optional(),
  /**
   * The connection the chat's model setting names, by its id on the computer
   * it was chosen on, and who that is signed in to (`accountFingerprint`)
   * where the setting says; absent with no model chosen.
   */
  modelConnection: z
    .object({ account: z.string().optional(), id: z.string() })
    .optional(),
  /**
   * The model chosen for the chat on another computer, while `modelURI` is
   * this computer's default because nothing here runs it.
   */
  modelURIElsewhere: AIGatewayModelURI.Schema.optional(),
  title: z.string(),
  updatedAt: z.date(),
});

export type ChatInfo = z.output<typeof ChatInfoSchema>;
