import { z } from "zod";

import {
  defineTool,
  type MacAppDefinition,
  type MacAppTool,
  MacosRefused,
  type ToolContext,
  ToolRefusal,
} from "../mac-apps/tool";
import {
  MAC_SETTINGS_PAGES,
  type SettingsPage,
  WINDOWS_SETTINGS_PAGES,
} from "./pages";
import { type SettingContext, type SettingHere } from "./setting";
import { COMPUTER_SETTINGS, FINDER } from "./settings";

const SettingValueSchema = z.object({ label: z.string(), value: z.string() });

/** The directory's format for changing the settings of the computer the app is on. */
export const COMPUTER_SETTINGS_FORMAT = "computer-settings";

/** One setting `set_settings` changed: its value on either side as a card shows it, each with the JSON that sets it again. */
const ComputerSettingChangeSchema = z.object({
  after: SettingValueSchema,
  before: SettingValueSchema,
  id: z.string(),
  title: z.string(),
  /** False where setting the value from before again would not bring back what was there. */
  undoable: z.boolean(),
});

/** What `set_settings` answers, which the app-call path reads the card's rows from. */
export const SetSettingsAnswerSchema = z.object({
  changed: z.array(ComputerSettingChangeSchema),
  notChanged: z.array(z.object({ id: z.string(), why: z.string() })),
  notes: z.array(z.string()).optional(),
});

/**
 * The `_meta` key of the progress `set_settings` sends as each setting
 * changes, with the change: a call stopped while the person is asked about
 * the displays never answers, and what it changed before that stays changed.
 */
export const SETTING_CHANGED_META = "tryinstrument.com/setting-changed";

/** What `list_settings` answers. */
export const ListSettingsAnswerSchema = z.object({
  settings: z.array(
    z.object({
      choices: z.array(z.string()).optional(),
      id: z.string(),
      /** The value is the main screen's, and another screen has a different one. */
      screensDiffer: z.literal(true).optional(),
      takes: z.string(),
      title: z.string(),
      /** Why the value is null. */
      unavailable: z.string().optional(),
      value: z.union([z.boolean(), z.number(), z.string(), z.null()]),
    }),
  ),
  settingsPages: z
    .array(z.object({ link: z.string(), name: z.string() }))
    .optional(),
});

interface RowHere extends SettingHere {
  id: string;
  isFile: boolean;
  takes: z.ZodType;
}

/** The settings one system has, each under its id. */
function rowsOn(system: "mac" | "windows"): RowHere[] {
  return COMPUTER_SETTINGS.flatMap(({ id, isFile, takes, ...on }) => {
    const here = on[system];
    return here === undefined ? [] : [{ ...here, id, isFile, takes }];
  });
}

function settingContext(context: ToolContext): SettingContext {
  const { computer } = context.backend;
  if (computer === undefined) {
    throw new ToolRefusal("This build can't reach this computer's settings.");
  }
  return { ...context, computer };
}

/** A failure in words, or a throw of macOS keeping the app out, which has a card of its own. */
function whyFailed(error: unknown): string {
  if (error instanceof MacosRefused || !(error instanceof Error)) {
    throw error;
  }
  return error.message;
}

function settingsTools(
  rows: RowHere[],
  pages: readonly SettingsPage[],
): MacAppTool[] {
  const ids = z.enum(rows.map(({ id }) => id));
  return [
    defineTool({
      description:
        "Every setting set_settings can change on this computer, with its value now and what it takes, and the pages of the system's own Settings. Nothing else can be changed here: for any other setting, link its page for the person as a Markdown link.",
      input: {
        only: z
          .array(ids)
          .describe("Only these settings, without the pages.")
          .optional(),
      },
      name: "list_settings",
      output: ListSettingsAnswerSchema.shape,
      readOnly: true,
      run: async ({ only }, context) => {
        const on = settingContext(context);
        const settings: z.output<typeof ListSettingsAnswerSchema>["settings"] =
          [];
        for (const row of rows) {
          if (only !== undefined && !only.includes(row.id)) {
            continue;
          }
          const about = {
            id: row.id,
            takes: row.takes.description ?? "",
            title: row.title,
          };
          try {
            const now = await row.value(on);
            const choices = await row.choices?.(on);
            settings.push({
              ...about,
              ...(choices && { choices }),
              ...(now?.screensDiffer && { screensDiffer: true }),
              ...(now === undefined && {
                unavailable: "This computer has none to set.",
              }),
              value:
                ListSettingsAnswerSchema.shape.settings.element.shape.value.parse(
                  now?.value ?? null,
                ),
            });
          } catch (error) {
            settings.push({
              ...about,
              unavailable: whyFailed(error),
              value: null,
            });
          }
        }
        return {
          structured: {
            settings,
            ...(only === undefined && { settingsPages: [...pages] }),
          },
        };
      },
    }),
    defineTool({
      description:
        "Change one or several settings on this computer at once; a card under your reply shows each one's value before and after, with an Undo. `changed` has only what read back as asked; tell the person about anything under `notChanged`. A change to the displays has the computer ask the person to keep it and waits for their answer, so say that before the call.",
      files: rows.flatMap(({ id, isFile }) => (isFile ? [id] : [])),
      input: Object.fromEntries(
        rows.map(({ id, takes }) => [id, takes.optional()]),
      ),
      name: "set_settings",
      output: SetSettingsAnswerSchema.shape,
      readOnly: false,
      run: async (wanted: Record<string, unknown>, context) => {
        const on = settingContext(context);
        const asked = rows.filter(({ id }) => wanted[id] !== undefined);
        if (context.undoing) {
          asked.reverse();
        }
        if (asked.length === 0) {
          throw new ToolRefusal(
            `Give at least one setting: ${rows.map(({ id }) => id).join(", ")}.`,
          );
        }
        const changed: z.output<typeof ComputerSettingChangeSchema>[] = [];
        const notChanged: { id: string; why: string }[] = [];
        const notes: string[] = [];
        for (const { change, id, title } of asked) {
          try {
            const outcome = await change(on, wanted[id]);
            if (outcome.state === "unchanged") {
              notChanged.push({ id, why: outcome.why });
              continue;
            }
            const { after, before, note, undoable } = outcome;
            const landed = { after, before, id, title, undoable };
            changed.push(landed);
            await context.settingChanged?.(landed);
            if (note !== undefined) {
              notes.push(note);
            }
          } catch (error) {
            // What already changed has to reach its card, so macOS's own
            // refusal is thrown only while nothing has.
            const why =
              error instanceof MacosRefused && changed.length > 0
                ? error.message
                : whyFailed(error);
            notChanged.push({ id, why });
          }
        }
        return {
          structured: {
            changed,
            notChanged,
            ...(notes.length > 0 && { notes }),
          },
        };
      },
    }),
  ];
}

/** The Mac's settings, changed through System Events, Finder and the Mac's own programs. */
const SYSTEM_SETTINGS_APP: MacAppDefinition = {
  about:
    "System Settings changes a few settings of this Mac: dark mode, wallpaper, the volume, the speakers and microphone, the screen's resolution, mirroring displays, the Dock, file extensions, the default printer and staying awake.",
  // The app macOS asks about, which has the appearance and Dock settings.
  bundleId: "com.apple.systemevents",
  changesSettings: true,
  faceless: true,
  macosName: "System Events",
  name: "System Settings",
  permissions: [
    { allows: "Change settings on this Mac", id: "settings", needs: "app" },
    {
      allows: "Show or hide file extensions",
      id: "file-extensions",
      needs: { control: FINDER },
    },
  ],
  server: "system-settings",
  through: "script",
  tools: settingsTools(rowsOn("mac"), MAC_SETTINGS_PAGES),
};

/** Windows' settings, changed through the calls Microsoft documents for them. */
const WINDOWS_SETTINGS_APP: MacAppDefinition = {
  about:
    "Windows Settings changes a few settings of this PC: dark mode, wallpaper, the volume, the screen's resolution, mirroring displays, the taskbar, file extensions, the default printer and staying awake.",
  bundleId: "windows.immersivecontrolpanel",
  changesSettings: true,
  name: "Windows Settings",
  platform: "win32",
  server: "windows-settings",
  through: "script",
  tools: settingsTools(rowsOn("windows"), WINDOWS_SETTINGS_PAGES),
};

/** The apps that change a computer's settings, one for each system that has one. */
export const COMPUTER_SETTINGS_APPS: readonly MacAppDefinition[] = [
  SYSTEM_SETTINGS_APP,
  WINDOWS_SETTINGS_APP,
];
