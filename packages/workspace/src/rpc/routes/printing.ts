import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { chatAskStates, thisDevice } from "../../lib/chat/asks";
import {
  answerPrintAsk,
  answerPrintedFile,
  cancelPrintAsk,
} from "../../lib/chat/drive-asks";
import {
  printCardPdf,
  printCardPreview,
  printerNow,
  printersForCard,
} from "../../lib/printing/print-card";
import { reachedPrintFile } from "../../lib/printing/print-job";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { PrintSettingsSchema } from "../../schemas/print-settings";
import { base } from "../base";

/**
 * What the print card asks of the computer that put it up: the pictures of
 * its pages, the printers, the PDF for the system Print dialog, and the
 * person's answer. Only that computer prints, so the others are refused.
 */

const CardInput = z.object({ askId: z.string(), id: ChatIdSchema });

/** The print card's ask, on this computer, or a refusal saying it isn't up here. */
async function ownPrintAsk(id: z.output<typeof ChatIdSchema>, askId: string) {
  const state = (await chatAskStates(id)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (state?.ask.kind !== "print" || state.ask.device !== thisDevice()) {
    throw new ORPCError("NOT_FOUND", {
      message: "That print card isn’t up on this computer.",
    });
  }
  return state.ask;
}

/** Pictures of the card's pages as they print on a printer, with that printer's state. */
const preview = base
  .input(
    CardInput.extend(
      PrintSettingsSchema.pick({ fit: true, paper: true, printer: true }).shape,
    ),
  )
  .handler(async ({ context, input }) => {
    const ask = await ownPrintAsk(input.id, input.askId);
    return printCardPreview(
      await reachedPrintFile(input.id, ask),
      {
        ...(input.fit ? { fit: input.fit } : {}),
        ...(input.paper ? { paper: input.paper } : {}),
        printer: input.printer,
      },
      context.services.printing,
    );
  });

/** Every printer on this computer, for the card's menu. */
const printers = base.handler(() => printersForCard());

/** A printer's state now, while the card's job prints. */
const printer = base
  .input(z.object({ name: z.string() }))
  .handler(({ input }) => printerNow(input.name));

/** Writes the PDF Print would send, for the system Print dialog that Options… opens. */
const pdf = base
  .input(CardInput.extend({ settings: PrintSettingsSchema }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ context, input }) => {
    const ask = await ownPrintAsk(input.id, input.askId);
    return {
      path: await printCardPdf(
        input.id,
        ask.id,
        await reachedPrintFile(input.id, ask),
        input.settings,
        context.services.printing,
      ),
    };
  });

/** Print, Don’t print, or printed from the system Print dialog. */
const answer = base
  .input(
    CardInput.extend({
      decision: z.enum(["declined", "in-dialog", "print"]),
      settings: PrintSettingsSchema.optional(),
    }),
  )
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerPrintAsk(
      input.id,
      input.askId,
      {
        decision: input.decision,
        ...(input.settings ? { settings: input.settings } : {}),
      },
      context.services,
    );
  });

/** The person printed a file from its own tab, which answers any card up for it. */
const printedFile = base
  .input(z.object({ file: AbsolutePathSchema }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerPrintedFile(input.file, context.services);
  });

/** Cancel Printing, while the card's job prints. */
const cancel = base
  .input(CardInput)
  .output(z.void())
  .handler(async ({ input }) => {
    await cancelPrintAsk(input.id, input.askId);
  });

export const printing = {
  answer,
  cancel,
  pdf,
  preview,
  printedFile,
  printer,
  printers,
};
