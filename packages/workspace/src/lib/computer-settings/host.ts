import { execa } from "execa";
import { z } from "zod";

import { bundledLaunch } from "../apps/mcp/local-server";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { workspacePlaces } from "../workspace-places";
import {
  COMPUTER_SETTINGS_APPS,
  ListSettingsAnswerSchema,
  SETTING_CHANGED_META,
  SetSettingsAnswerSchema,
} from "./apps";

type SettingChange = SessionMessageDataPart.SettingChange;

/** What the id of a computer's setting starts with on a card, where the app's own settings have theirs. */
const PREFIX = "computer:";

export function isComputerSetting(id: string): boolean {
  return id.startsWith(PREFIX);
}

/** How long reading the settings from the app may take. */
const READ_TIMEOUT_MS = 30_000;
/** How long undoing them may take, which for the displays waits for the person to keep each change. */
const UNDO_TIMEOUT_MS = 120_000;

/** The card's rows for what a `set_settings` call answered, none for any other answer. */
export function computerSettingChanges(answer: unknown): SettingChange[] {
  const parsed = SetSettingsAnswerSchema.safeParse(answer);
  return parsed.success
    ? parsed.data.changed.map(({ after, before, id, title, undoable }) => ({
        after,
        before,
        id: `${PREFIX}${id}`,
        title,
        ...(!undoable && { undoable }),
      }))
    : [];
}

/** The card's row for a setting a `set_settings` call says, by its progress, that it changed. */
export function settingChangedIn(progress: unknown): SettingChange[] {
  const parsed = z
    .object({ _meta: z.object({ [SETTING_CHANGED_META]: z.unknown() }) })
    .safeParse(progress);
  return parsed.success
    ? computerSettingChanges({
        changed: [parsed.data._meta[SETTING_CHANGED_META]],
        notChanged: [],
      })
    : [];
}

/**
 * Runs one tool of this computer's settings app from the app itself, which
 * the person asked for from a card, in a process of its own as a chat's
 * calls are.
 */
async function runSettingsTool(
  tool: "list_settings" | "set_settings",
  args: Record<string, unknown>,
): Promise<unknown> {
  const { macAppsServer } = workspacePlaces();
  const app =
    macAppsServer &&
    COMPUTER_SETTINGS_APPS.find(
      ({ platform }) => platform === macAppsServer.platform,
    );
  const launch = app && bundledLaunch({ package: app.server });
  if (launch === undefined || launch.isErr()) {
    throw new Error("This build can't reach this computer's settings.");
  }
  const { command, env } = launch.value;
  const { stdout } = await execa(
    command,
    [...launch.value.args, tool, JSON.stringify(args)],
    {
      env,
      timeout: tool === "list_settings" ? READ_TIMEOUT_MS : UNDO_TIMEOUT_MS,
      windowsHide: true,
    },
  );
  return JSON.parse(stdout);
}

/**
 * Each setting's value now by its card's id, as a change holds it, without
 * the ones that can't be read or that differ between screens: a change holds
 * one value for every screen, so none of those still stands.
 */
export async function computerSettingValues(
  ids: readonly string[],
): Promise<Map<string, string>> {
  const only = ids
    .filter(isComputerSetting)
    .map((id) => id.slice(PREFIX.length));
  if (only.length === 0) {
    return new Map();
  }
  const { settings } = ListSettingsAnswerSchema.parse(
    await runSettingsTool("list_settings", { only }),
  );
  return new Map(
    settings.flatMap(({ id, screensDiffer, value }) =>
      value === null || screensDiffer
        ? []
        : [[`${PREFIX}${id}`, JSON.stringify(value)]],
    ),
  );
}

/** Sets each change's setting back to its value from before, and answers the ones that went back. */
export async function undoComputerSettings(
  changes: readonly SettingChange[],
): Promise<SettingChange[]> {
  if (changes.length === 0) {
    return [];
  }
  const { changed } = SetSettingsAnswerSchema.parse(
    await runSettingsTool(
      "set_settings",
      Object.fromEntries(
        changes.map(({ before, id }) => [
          id.slice(PREFIX.length),
          z.json().parse(JSON.parse(before.value)),
        ]),
      ),
    ),
  );
  const back = new Set(changed.map(({ id }) => `${PREFIX}${id}`));
  return changes.filter(({ id }) => back.has(id));
}
