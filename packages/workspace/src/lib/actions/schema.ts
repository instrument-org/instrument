import { z } from "zod";

/**
 * One thing the person did in the app, as the action log or the app's
 * history keeps it. Only what happens in Instrument is ever recorded: the
 * app's own screens, the files and folders opened or changed through it, the
 * chats read in it, the pages visited in its browser, and what it showed
 * them. A field is the place's own name or path as the person sees it, never
 * content.
 */
const At = z.iso.datetime();

const PathsSchema = z.array(z.string()).min(1);

/** Whether what a line names is a folder, absent on a line an earlier build wrote. */
const IsFolderSchema = z.boolean().optional();

/** A page the person (not an agent) visited in the app's browser. */
const PageSchema = z.object({
  at: At,
  kind: z.literal("page"),
  title: z.string().optional(),
  url: z.string(),
});

/** A file the person opened in one of the app's tabs. */
const FileSchema = z.object({
  at: At,
  kind: z.literal("file"),
  path: z.string(),
});

/** A file the person opened in another app from Instrument, and that app's name when it is known. */
const OpenWithSchema = z.object({
  app: z.string().optional(),
  at: At,
  kind: z.literal("open-with"),
  path: z.string(),
});

/** A file the person downloaded in the app's browser: where it landed, and the address it came from without its query. */
const DownloadSchema = z.object({
  at: At,
  kind: z.literal("download"),
  path: z.string(),
  url: z.string().optional(),
});

/**
 * Who made a change, where it was not the person: the app, on its own (a
 * default model it chose on a sign-in, a sign-out the server forced).
 */
const ByAppSchema = z.literal("app").optional();

/**
 * A permission answered or a rule changed: a folder or a Mac app the person
 * allowed a chat to use from its card, or refused it, the chat by its id and
 * title; or, with no chat, a rule every chat meets that they set in
 * Settings › Permissions (allowed, ask first, refused, or the rule removed),
 * or every rule reset. The folder by its path or the app by its name.
 */
const PermissionSchema = z.object({
  app: z.string().optional(),
  at: At,
  did: z.enum(["allowed", "ask first", "refused", "removed", "reset"]),
  id: z.string().optional(),
  kind: z.literal("permission"),
  path: z.string().optional(),
  title: z.string().optional(),
});

/** What every change to one of the app's own things has: the thing, and its name as the person sees it. */
function changeFields<Thing extends string>(thing: Thing) {
  return {
    at: At,
    kind: z.literal("change"),
    name: z.string(),
    thing: z.literal(thing),
  };
}

/**
 * Something of the app's own the person changed, by its name: one shape for
 * each thing and what can be done to it, so `from` and `to` are read one way
 * in each.
 */
const ChangeSchema = z.discriminatedUnion("thing", [
  /** A bookmark added or removed, by its title. */
  z.object({
    ...changeFields("bookmark"),
    did: z.enum(["added", "removed"]),
  }),
  /** Several bookmarks added or removed, or a card's changes to them an agent made undone, by how many. */
  z.object({
    ...changeFields("bookmarks"),
    did: z.enum(["added", "removed", "undone"]),
  }),
  /** The browser's data cleared, its name what went, and `to` the site it was cleared for, where it was one site's. */
  z.object({
    ...changeFields("browsing data"),
    did: z.literal("cleared"),
    to: z.string().optional(),
  }),
  z.discriminatedUnion("did", [
    /** A chat, with its id, archived or taken out of the archive, trashed or put back. */
    z.object({
      ...changeFields("chat"),
      did: z.enum(["archived", "put back", "trashed", "unarchived"]),
      id: z.string(),
    }),
    /** A chat renamed, `from` its old title where it had one. */
    z.object({
      ...changeFields("chat"),
      did: z.literal("renamed"),
      from: z.string().optional(),
      id: z.string(),
    }),
    /** A chat moved `to` a project, or out of one without. */
    z.object({
      ...changeFields("chat"),
      did: z.literal("moved"),
      id: z.string(),
      to: z.string().optional(),
    }),
    /** A chat given another model, `to` it. */
    z.object({
      ...changeFields("chat"),
      did: z.literal("model changed"),
      id: z.string(),
      to: z.string(),
    }),
    /** A card's changes to chats an agent made undone, the name their titles. */
    z.object({ ...changeFields("chat"), did: z.literal("undone") }),
  ]),
  /** A browser extension added, removed, or turned on or off. */
  z.object({
    ...changeFields("extension"),
    did: z.enum(["added", "removed", "turned off", "turned on"]),
  }),
  z.discriminatedUnion("did", [
    /** A folder added `to` a project, by its path. */
    z.object({
      ...changeFields("folder"),
      did: z.literal("added"),
      to: z.string(),
    }),
    /** A folder of skills loaded, by its path. */
    z.object({ ...changeFields("folder"), did: z.literal("loaded") }),
    /** A folder removed `from` a project, or without one a new folder taken back by Undo, by its path. */
    z.object({
      ...changeFields("folder"),
      did: z.literal("removed"),
      from: z.string().optional(),
    }),
  ]),
  /** A memory forgotten or put back, or a card's changes to memories an agent made undone. */
  z.object({
    ...changeFields("memory"),
    did: z.enum(["forgotten", "put back", "undone"]),
  }),
  z.discriminatedUnion("did", [
    /** A project created, removed or restored, or a card's changes to projects an agent made undone. */
    z.object({
      ...changeFields("project"),
      did: z.enum(["created", "removed", "restored", "undone"]),
    }),
    /** A project renamed, `from` its old name, which a feedback report leaves out. */
    z.object({
      ...changeFields("project"),
      did: z.literal("renamed"),
      from: z.string().optional(),
    }),
  ]),
  z.discriminatedUnion("did", [
    /** A workspace created, opened or removed. */
    z.object({
      ...changeFields("workspace"),
      did: z.enum(["created", "opened", "removed"]),
    }),
    /** A workspace moved, `to` its new folder. */
    z.object({
      ...changeFields("workspace"),
      did: z.literal("moved"),
      to: z.string(),
    }),
  ]),
]);

const LOGGED = [
  /** A folder shown in Files, with what was selected in it once the selection settled. */
  z.object({
    at: At,
    kind: z.literal("folder"),
    path: z.string(),
    selected: z.array(z.string()).optional(),
  }),
  /** A file the person saved an edit to in the app. */
  z.object({ at: At, kind: z.literal("edit"), path: z.string() }),
  /** Files moved or copied from one folder into another, by name. */
  z.object({
    at: At,
    from: z.string(),
    kind: z.enum(["move", "copy"]),
    names: PathsSchema,
    to: z.string(),
  }),
  z.object({
    at: At,
    from: z.string(),
    isFolder: IsFolderSchema,
    kind: z.literal("rename"),
    to: z.string(),
  }),
  z.object({ at: At, kind: z.literal("trash"), paths: PathsSchema }),
  z.object({ at: At, kind: z.literal("new-folder"), path: z.string() }),
  /** Another chat the person read, by its id and title. */
  z.object({
    at: At,
    id: z.string(),
    kind: z.literal("chat"),
    title: z.string(),
  }),
  /**
   * A sign-in to a connected app that went through or failed, a disconnect,
   * or the app removed, by the app's name, and by its slug, which says which
   * account of the service it was. One from before the slug was recorded has
   * the name alone.
   */
  z.object({
    at: At,
    did: z.enum(["disconnected", "removed", "sign-in failed", "signed in"]),
    kind: z.literal("app"),
    name: z.string(),
    slug: z.string().optional(),
  }),
  /**
   * An account the app runs on, by the provider's name ("ChatGPT", or the
   * app's own name for its account): signed in to or out of, or a sign-in
   * that failed; an API key added or removed; a provider turned on or off.
   */
  z.object({
    at: At,
    by: ByAppSchema,
    did: z.enum([
      "added",
      "removed",
      "sign-in failed",
      "signed in",
      "signed out",
      "turned off",
      "turned on",
    ]),
    kind: z.literal("account"),
    name: z.string(),
  }),
  /** Files put back where they were from the Trash, by their paths there. */
  z.object({
    at: At,
    isFolder: IsFolderSchema,
    kind: z.literal("put-back"),
    paths: PathsSchema,
  }),
  ChangeSchema,
  /** The app updated since this computer last ran it, from one version to another. */
  z.object({
    at: At,
    from: z.string(),
    kind: z.literal("update"),
    to: z.string(),
  }),
  /** An error or warning the app showed the person, in its own words. */
  z.object({
    at: At,
    kind: z.literal("error"),
    message: z.string(),
    where: z.string().optional(),
  }),
  /** One of the app's own screens: "Settings › Models", "Apps". */
  z.object({ at: At, kind: z.literal("screen"), name: z.string() }),
  /** A setting the person changed, or the app did (`by`), by its label, and what it became. */
  z.object({
    at: At,
    by: ByAppSchema,
    kind: z.literal("setting"),
    name: z.string(),
    value: z.string(),
  }),
  /**
   * Where the log stopped writing a kind for the rest of a minute, or
   * everything for the rest of a day, and how much it left out.
   */
  z.object({
    at: At,
    dropped: z.number().int().min(1),
    kind: z.literal("capped"),
    of: z.string(),
  }),
  PermissionSchema,
] as const;

/**
 * One line of the action log. Pages and files opened and files downloaded
 * are not among them: the app's history and its download list keep them
 * (`PersonData.readPersonHistory`), and the readers put them
 * together. The permissions answered before the log kept them are read from
 * the chats' permissions as well.
 */
export const LoggedActionSchema = z.discriminatedUnion("kind", [...LOGGED]);

export type LoggedAction = z.output<typeof LoggedActionSchema>;

/**
 * What the person did, as every reader of it answers: the action log's
 * lines, the history's pages and files, and the permissions they answered.
 */
export const ActionSchema = z.discriminatedUnion("kind", [
  ...LOGGED,
  PageSchema,
  FileSchema,
  OpenWithSchema,
  DownloadSchema,
]);

export type Action = z.output<typeof ActionSchema>;

/** A page visited, a file opened or a file downloaded, as the app's history and download list answer them. */
export type HistoryAction = Extract<
  Action,
  { kind: "download" | "file" | "open-with" | "page" }
>;

/** An action as a capture point reports it to the log, which stamps the time. */
export type ActionInput = LoggedAction extends infer A
  ? A extends { at: string }
    ? Omit<A, "at">
    : never
  : never;
