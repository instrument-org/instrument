import { z } from "zod";

import { cutNote } from "../cut-note";
import { type MacAppBackend, type ScriptLanguage } from "./backend";

/** A call the tool turns down, in words the agent can act on. */
export class ToolRefusal extends Error {}

/** The refusal for a run of the helper stopped for taking too long. */
export class HelperTimedOut extends ToolRefusal {}

/**
 * macOS keeping Instrument out of the app: the privacy setting is off,
 * Automation was refused, or an Apple Event timed out the way one does
 * while macOS's own prompt is up. `automation` when it was a script's
 * Apple Event, which macOS asks about under Automation.
 */
export class MacosRefused extends Error {
  constructor(
    readonly reason: "denied" | "timed-out",
    message: string,
    readonly automation = false,
    /** The app macOS refused, where that is another than the server's own. */
    readonly app?: { bundleId: string; name: string },
  ) {
    super(message);
  }
}

/**
 * macOS keeping Instrument out of the folder an app keeps its data in, which
 * the person opens by choosing that folder in Instrument's folder panel.
 */
export class FolderRefused extends Error {
  constructor(
    /** The folder to choose, by its full path. */
    readonly folder: string,
    message: string,
  ) {
    super(message);
  }
}

/** A tool's answer: the data, and the text a person or the agent reads. */
interface ToolAnswer {
  structured: Record<string, unknown>;
  text: string;
}

/** What a tool runs with. */
export interface ToolContext {
  app: { bundleId: string; name: string };
  backend: MacAppBackend;
  /** Hands the app a setting the tool changed (`ComputerSettingChangeSchema`) before the call answers. */
  settingChanged?: (change: object) => Promise<void>;
  signal?: AbortSignal;
  /** The app itself is undoing a card's changes, so the last made goes back first. */
  undoing?: true;
}

/** One tool of a Mac app, with its input checked before it runs. */
export interface MacAppTool {
  /** Its arguments by name, in the order its schema lists them, and whether each may be left out. */
  args: { name: string; optional: boolean }[];
  /**
   * The arguments that, given, have the tool control the app through its
   * scripting (Photos' search), which macOS asks about under Automation,
   * apart from the privacy setting of the app's data the rest of the tool
   * reads by. The app-call path asks macOS about both before the call.
   * `true` for a tool that only controls the app (Music's playback, sending
   * in Messages), which the app-call path asks macOS about under Automation
   * alone.
   */
  automation: string[] | true;
  call: (args: unknown, context: ToolContext) => Promise<ToolAnswer>;
  description: string;
  /**
   * The arguments that name files the app reads outside every sandbox, which
   * the app-call path holds to the chat's folder rules before the call and
   * hands over as absolute paths.
   */
  files: string[];
  /**
   * The arguments that name a folder the app writes into outside every
   * sandbox, which the app-call path holds to the chat's folder rules for
   * writing before the call and hands over as absolute paths.
   */
  folders: string[];
  input: z.ZodObject;
  name: string;
  output: z.ZodObject;
  readOnly: boolean;
  /**
   * Whether the tool reaches the app through what macOS asks about for it
   * (its data's privacy setting, or Automation for a scripted app). False
   * for one that reads a file the app keeps (Messages' history), which
   * macOS guards by its folder instead, so the app-call path asks nothing
   * of macOS before it.
   */
  reachesApp: boolean;
}

/** The refusal for arguments a tool's input schema turns down, each problem under the argument it is in. */
export function inputRefusal(error: z.ZodError): ToolRefusal {
  return new ToolRefusal(
    error.issues
      .map(
        (issue) =>
          `${issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
      )
      .join("; "),
  );
}

/**
 * A tool from its schemas and what it runs, its input parsed strictly so a
 * misspelled key is named. One that takes a `limit` names the list the limit
 * cuts (`limited`): its answer then says under `more` when there was more.
 * Arguments named only as the server starts, a computer's settings, have no
 * `limit` to ask that of.
 */
export function defineTool<In extends z.ZodRawShape, Out extends z.ZodRawShape>(
  spec: ToolSpec<In, Out> &
    (string extends keyof In
      ? unknown
      : "limit" extends keyof In
        ? { limited: object }
        : unknown),
): MacAppTool {
  const { limited } = spec;
  const input = z.strictObject(spec.input);
  const output = z.object({
    ...spec.output,
    ...(limited && { more: z.string().optional() }),
  });
  return {
    args: Object.entries(spec.input).map(([name, schema]) => ({
      name,
      optional: z.safeParse(schema, undefined).success,
    })),
    automation: spec.automation ?? [],
    call: async (args, context) => {
      const parsed = input.safeParse(args);
      if (!parsed.success) {
        throw inputRefusal(parsed.error);
      }
      const asked = LimitInput.parse(parsed.data).limit;
      const limit = limited && (asked ?? limited.default ?? Infinity);
      const answer = await spec.run(
        parsed.data,
        context,
        limit === undefined ? Infinity : limit + 1,
      );
      const structured: Record<string, unknown> = { ...answer.structured };
      const found = limited && structured[limited.list];
      if (limited && limit !== undefined && Array.isArray(found)) {
        const each =
          limited.each &&
          (parsed.data as Record<string, unknown>)[limited.each];
        const shown = found.slice(
          0,
          Array.isArray(each) ? limit * each.length : limit,
        );
        structured[limited.list] = shown;
        const { missed, more = found.length > limit, total } = answer;
        const said = [
          ...(more
            ? [
                cutNote({
                  rest: "Pass a larger limit, or narrow the call, for the rest.",
                  shown: shown.length,
                  total,
                  what: limited.list,
                }),
              ]
            : []),
          ...(missed === undefined ? [] : [missed]),
        ];
        if (said.length > 0) {
          structured.more = said.join(" ");
        }
      }
      return {
        structured,
        text:
          answer.text ??
          [JSON.stringify(structured, null, 2), ...(answer.after ?? [])].join(
            "\n\n",
          ),
      };
    },
    description: spec.description,
    files: spec.files ?? [],
    folders: spec.folders ?? [],
    input,
    name: spec.name,
    output,
    reachesApp: spec.reachesApp ?? true,
    readOnly: spec.readOnly,
  };
}

const LimitInput = z.object({ limit: z.number().optional() });

interface ToolSpec<In extends z.ZodRawShape, Out extends z.ZodRawShape> {
  automation?: (keyof In & string)[] | true;
  description: string;
  files?: (keyof In & string)[];
  folders?: (keyof In & string)[];
  input: In;
  /**
   * For a tool that takes a `limit`: the list in its answer that it cuts, the
   * limit where none is given, and in `each` an argument that may be a list,
   * where the limit is for each of its items.
   */
  limited?: {
    default?: number;
    each?: keyof In & string;
    list: keyof Out & string;
  };
  name: string;
  output: Out;
  readOnly: boolean;
  reachesApp?: false;
  /**
   * `take` is how many of the limited list to ask the app for: one more than
   * the limit, which is how the answer knows there are more. `Infinity`
   * where there is no limit.
   */
  run: (
    input: z.output<z.ZodObject<In>>,
    context: ToolContext,
    take: number,
  ) => Promise<{
    /** Lines the text ends with, after the data. */
    after?: string[];
    /** What the app itself left unread, and how to reach it, beside what the limit cut. */
    missed?: string;
    /** Whether there were more than the limit, where the list's length doesn't show it. */
    more?: boolean;
    structured: z.output<z.ZodObject<Out>>;
    /** In place of the data as JSON. */
    text?: string;
    /** How many there are in all, where the app said. */
    total?: number;
  }>;
}

/**
 * Something macOS asks the person about before Instrument can do part of
 * what an app's tools do, each asked and answered apart from the others.
 */
export interface MacAppPermission {
  /** What a yes lets the person's chats do, as the app's page lists it. */
  allows: string;
  /** What names it within the app. */
  id: string;
  /**
   * What macOS keeps: `app` what it asks about the app itself (its data's
   * setting, its folder, or controlling one reached through its scripts),
   * `control` controlling an app by its scripts apart from its data, or
   * another app the tools control, and `folder` a folder, from the home
   * folder, macOS guards apart from the app's own, with what it `holds`.
   */
  needs:
    | "app"
    | "control"
    | { control: { bundleId: string; name: string } }
    | { folder: string; holds: string };
}

/** One of the Mac's own apps as a bundled MCP app. */
export interface MacAppDefinition {
  /** What the app is for, the opening line of its guide. */
  about: string;
  bundleId: string;
  /**
   * Its tools change this computer's settings, and answer with each change
   * for the reply's card (`SetSettingsAnswerSchema`).
   */
  changesSettings?: true;
  /** It has no window or Dock icon, so starting it to be asked about shows the person nothing. */
  faceless?: true;
  /** What macOS calls the app it asks about, where that is not `name`. */
  macosName?: string;
  /** The Mac app's own name, which its folder in Apps and its cards use. */
  name: string;
  /**
   * What macOS asks about for its tools, in the order connecting it asks,
   * for one it asks about more than once. The first is what connects it,
   * and the rest are each for part of what it does.
   */
  permissions?: readonly [MacAppPermission, ...MacAppPermission[]];
  /** The system it runs on, where that is not a Mac. */
  platform?: "win32";
  /** The bundled server's name, which is also the directory's slug for the app. */
  server: string;
  tools: MacAppTool[];
  /** How it is reached: Apple's frameworks through the helper, or the app's scripts. */
  through: "helper" | "script";
}

/**
 * Flags for the helper, from the values given: `--name value` for each, a
 * bare `--name` for `true`, nothing for what was left out or for `Infinity`,
 * a limit that is none. The helper reads any word that starts with `--` as a
 * flag, so a value that does is refused.
 */
export function helperFlags(
  values: Record<string, boolean | number | string | undefined>,
): string[] {
  return Object.entries(values).flatMap(([name, value]) => {
    if (value === undefined || value === false || value === Infinity) {
      return [];
    }
    if (value === true) {
      return [`--${name}`];
    }
    const text = String(value);
    if (text.startsWith("--")) {
      throw new ToolRefusal(`${name} can't start with "--".`);
    }
    return [`--${name}`, text];
  });
}

/**
 * The helper's JSON answer to one command, parsed with `schema` before it
 * is trusted. Its exit code 2 is macOS refusing the app; any other failure
 * is the sentence it wrote.
 */
export async function runHelper<T extends z.ZodType>(
  { app, backend, signal }: ToolContext,
  args: string[],
  schema: T,
): Promise<z.output<T>> {
  if (backend.helper === undefined) {
    throw new ToolRefusal(`this build has no way into ${app.name}.`);
  }
  const result = await backend.helper(args, signal);
  if (result.exitCode === 2) {
    throw new MacosRefused("denied", result.stderr.trim());
  }
  if (result.timedOut) {
    throw new HelperTimedOut(result.stderr.trim());
  }
  if (result.exitCode !== 0) {
    throw new ToolRefusal(
      result.stderr.trim() || `${app.name} failed without saying why.`,
    );
  }
  return schema.parse(JSON.parse(result.stdout));
}

/**
 * What to say for the error numbers a script raises, by number: a sentence,
 * or one made from the error's own message.
 */
export type ScriptErrors = Record<
  number,
  string | ((message: string) => string)
>;

/** osascript's report of a script that failed: the message and its number. */
const EXECUTION_ERROR =
  /execution error: (?<message>[\s\S]*?) \((?<code>-?\d+)\)\s*$/;

/** The words an app puts ahead of its own error, which say nothing the tool doesn't. */
const APP_GOT_AN_ERROR = /^.+? got an error: /;

/** The words `osascript` puts ahead of what a JavaScript script threw. */
const THROWN = /^(?:Error: )+/;

/**
 * Runs one of the app's own scripts and answers what it printed, its last
 * line break dropped. A failure is said in words: `errors` for the numbers
 * the script raises itself, and for the system's own, what to do about them.
 * `language` is what the script is written in, where that is not AppleScript.
 */
export async function runScript(
  { app, backend, signal }: ToolContext,
  script: string,
  values: string[],
  errors: ScriptErrors = {},
  language?: ScriptLanguage,
): Promise<string> {
  const result = await backend.script(script, values, signal, language);
  if (result.exitCode === 0) {
    return result.stdout.replace(/\n$/, "");
  }
  const reported = EXECUTION_ERROR.exec(result.stderr.trim())?.groups;
  if (!reported) {
    throw new ToolRefusal(
      result.stderr.trim() || `${app.name} failed without saying why.`,
    );
  }
  const code = Number(reported.code);
  const message = (reported.message ?? "")
    .replace(THROWN, "")
    .replace(APP_GOT_AN_ERROR, "")
    .trim();
  const own = errors[code];
  if (own !== undefined) {
    throw new ToolRefusal(typeof own === "string" ? own : own(message));
  }
  switch (code) {
    case -1743: {
      throw new MacosRefused(
        "denied",
        `macOS keeps Instrument from controlling ${app.name}.`,
        true,
        app,
      );
    }
    case -1712: {
      // A script to an app nobody has let the app control waits on macOS's
      // prompt until the event times out; the app-call path asks macOS
      // whether that prompt is what held it.
      throw new MacosRefused(
        "timed-out",
        `${app.name} took too long to answer. It may be busy or showing a dialog; try again, or ask the person to look at ${app.name}.`,
        true,
        app,
      );
    }
    case -600:
    case -609: {
      throw new ToolRefusal(
        `${app.name} quit or couldn't be opened. Try again; if it fails again, ask the person to open ${app.name}.`,
      );
    }
    default: {
      throw new ToolRefusal(message);
    }
  }
}
