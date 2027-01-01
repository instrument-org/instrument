import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  ChangesCardSchema,
  markSettingsUndone,
} from "../../lib/chat/card-undone";
import { recordAction } from "../../lib/actions/log";
import { TypedError } from "../../lib/errors";
import { changesTo } from "../../lib/live-changes";
import {
  canSetBackHere,
  settingValues,
  undoSettingChanges,
} from "../../lib/setting-changes";
import {
  setSuggestsNextMessage,
  suggestsNextMessage,
} from "../../lib/settings/suggest-next-message";
import { WORKSPACE_SETTINGS } from "../../lib/settings/workspace-settings";
import { DeviceIdSchema } from "../../schemas/device-id";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { base, toORPCError } from "../base";
import { distinct, liveRead } from "../live-read";

/**
 * Takes back what a turn's `settings` commands did, from its card's entries:
 * each setting goes back to what it held before, but for one changed since.
 * The app's settings are one computer's, so a card from another with any of
 * them undoes nothing here (`canSetBackHere`).
 */
const undoChanges = base
  .input(
    z.object({
      /** The card the Undo is on, which is marked undone. */
      card: ChangesCardSchema.optional(),
      changes: z.array(SessionMessageDataPart.SettingChangeSchema),
      /** The computer the changes were made on. */
      device: DeviceIdSchema.optional(),
    }),
  )
  .output(
    z.object({
      /** The settings, by id, still as the turn set them. */
      left: z.array(z.string()),
      skipped: z.number(),
      undone: z.number(),
    }),
  )
  .handler(async ({ context, input }) => {
    const ids = input.changes.map(({ id }) => id);
    if (!canSetBackHere(ids, input.device)) {
      return { left: [], skipped: input.changes.length, undone: 0 };
    }
    const { undoneChanges, ...outcome } = await undoSettingChanges(
      context.services.preferences,
      input.changes,
    );
    // Recorded before the card is marked, which can fail with the settings
    // already back.
    for (const change of undoneChanges) {
      recordAction({
        kind: "setting",
        name: change.title,
        value: change.before.label,
      });
    }
    if (input.card) {
      await markSettingsUndone(input.card, outcome);
    }
    return outcome;
  });

/**
 * Each setting's value now, by id, for a card to tell what still stands, or
 * null where what the card changed is another computer's.
 */
const values = base
  .input(
    z.object({
      device: DeviceIdSchema.optional(),
      /** The settings the card changed. */
      ids: z.array(z.string()),
    }),
  )
  .output(z.record(z.string(), z.string()).nullable())
  .handler(async ({ context, input }) =>
    canSetBackHere(input.ids, input.device)
      ? Object.fromEntries(
          await settingValues(context.services.preferences, input.ids),
        )
      : null,
  );

/** Whether chats offer a next message, on every computer sharing the workspace. */
const liveSuggestNextMessage = base
  .output(eventIterator(z.boolean()))
  .handler(async function* ({ signal }) {
    yield* distinct(
      liveRead({
        changes: [changesTo("setting.changed", signal)],
        read: suggestsNextMessage,
      }),
    );
  });

const setSuggestNextMessage = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(async ({ errors, input }) => {
    try {
      await setSuggestsNextMessage(input.enabled);
    } catch (error) {
      throw toORPCError(
        new TypedError.Storage("The setting was not saved", { cause: error }),
        errors,
      );
    }
    recordAction({
      kind: "setting",
      name: WORKSPACE_SETTINGS["suggest-next-message"].title,
      value: input.enabled ? "On" : "Off",
    });
  });

export const settings = {
  live: { suggestNextMessage: liveSuggestNextMessage },
  setSuggestNextMessage,
  undoChanges,
  values,
};
