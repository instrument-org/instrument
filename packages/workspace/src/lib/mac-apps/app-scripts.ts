import { z } from "zod";

import { isRecord } from "../is-record";
import { type ScriptLanguage } from "./backend";
import {
  inputRefusal,
  type MacAppDefinition,
  type MacAppTool,
  runScript,
  ToolRefusal,
} from "./tool";

/**
 * The directory's `format` for a Mac app worked by scripts the directory has
 * for it: an app whose only way in is its scripting, with no server or
 * command line of its vendor's.
 */
export const APP_SCRIPTS_FORMAT = "app-scripts";

/** One value a script takes, as the directory writes it. */
const ScriptArgSchema = z.object({
  description: z.string().min(1),
  name: z.string().regex(/^[a-z][A-Za-z0-9_]*$/),
  /** Left out, the value has to be given. */
  optional: z.literal(true).optional(),
  type: z.enum(["boolean", "number", "string"]),
});

type ScriptArg = z.output<typeof ScriptArgSchema>;

function isUnique(names: string[]): boolean {
  return new Set(names).size === names.length;
}

/**
 * One script of a Mac app, as the directory writes it: a tool by `name`,
 * whose values reach the script only as `argv`, one for each of `args` in
 * their order, a value left out as the empty text.
 */
const AppScriptSchema = z.object({
  args: z
    .array(ScriptArgSchema)
    .refine((args) => isUnique(args.map(({ name }) => name)))
    .default([]),
  description: z.string().min(1),
  /** What the script is written in, where that is not AppleScript. */
  language: z
    .enum(["AppleScript", "JavaScript"] satisfies ScriptLanguage[])
    .optional(),
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  /** Whether the script only reads the app, changing nothing in it. */
  readOnly: z.boolean(),
  /**
   * The script's lines. It prints one JSON object, which is the tool's
   * answer, and says what went wrong by raising an error with those words.
   */
  script: z.array(z.string()).min(1),
});

type AppScript = z.output<typeof AppScriptSchema>;

/** The scripts the directory has for one Mac app, each a tool of its own name. */
export const AppScriptsSchema = z
  .array(AppScriptSchema)
  .min(1)
  .refine((scripts) => isUnique(scripts.map(({ name }) => name)));

/** What a tool takes for one of a script's values. */
function argSchema({ description, optional, type }: ScriptArg): z.ZodType {
  const value =
    type === "boolean"
      ? z.boolean()
      : type === "number"
        ? z.number()
        : // A program's arguments end at a null character.
          z.string().refine((text) => !text.includes("\u0000"), {
            message: "can't hold a null character",
          });
  return (optional ? value.optional() : value).describe(description);
}

/** A value as the script reads it in `argv`: text as it is, a number or a boolean as JSON writes it. */
function argvValue(value: unknown): string {
  return value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : JSON.stringify(value);
}

/** What a script printed, when that is one JSON object. */
function printedObject(printed: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(printed);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** One of the directory's scripts as a tool: its values checked, then handed to the script as `argv`. */
function scriptTool(written: AppScript): MacAppTool {
  const input = z.strictObject(
    Object.fromEntries(written.args.map((arg) => [arg.name, argSchema(arg)])),
  );
  const script = written.script.join("\n");
  return {
    args: written.args.map(({ name, optional }) => ({
      name,
      optional: optional === true,
    })),
    automation: [],
    call: async (args, context) => {
      const parsed = input.safeParse(args);
      if (!parsed.success) {
        throw inputRefusal(parsed.error);
      }
      const printed = await runScript(
        context,
        script,
        written.args.map(({ name }) => argvValue(parsed.data[name])),
        {},
        written.language,
      );
      const structured = printedObject(printed);
      if (structured === undefined) {
        throw new ToolRefusal(
          `${context.app.name} answered ${written.name} in a form that can't be read. Tell the person what you couldn't do.`,
        );
      }
      return { structured, text: JSON.stringify(structured, null, 2) };
    },
    description: written.description,
    files: [],
    folders: [],
    input,
    name: written.name,
    // The script names its own fields, so whatever object it prints is the answer.
    output: z.looseObject({}),
    reachesApp: true,
    readOnly: written.readOnly,
  };
}

/**
 * A Mac app the directory has scripts for, as a bundled MCP app: each
 * script a tool, run as the scripts of Mail and Notes are. The one
 * definition every such app is made by.
 */
export function scriptedApp(written: {
  bundleId: string;
  /** What the app is for, as its directory entry describes it. */
  description: string;
  name: string;
  scripts: z.output<typeof AppScriptsSchema>;
  /** The entry's slug, which is the server's name. */
  slug: string;
}): MacAppDefinition {
  return {
    about: written.description,
    bundleId: written.bundleId,
    name: written.name,
    server: written.slug,
    through: "script",
    tools: written.scripts.map(scriptTool),
  };
}
