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
  /** A sign-in to a connected app that went through or failed, a disconnect, or the app removed, by the app's name. */
  z.object({
    at: At,
    did: z.enum(["disconnected", "removed", "sign-in failed", "signed in"]),
    kind: z.literal("app"),
    name: z.string(),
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
  z.object({ at: At, kind: z.literal("put-back"), paths: PathsSchema }),
  /**
   * Something of the app's own the person changed, by its name: a chat
   * (with its id) trashed, put back, archived, renamed (`from` its old
   * title), moved to a project (`to` it, or out of one without), or given
   * another model (`to` it); a project created, removed, restored or
   * renamed (`from` its old name); a memory forgotten or put back; a
   * browser extension added, removed, or turned on or off; a workspace
   * created, opened, removed or moved (`to` its new folder); the browser's
   * data cleared, its name what went and `to` the site or the time it was
   * cleared for; a new folder taken back by Undo, by its path; a folder
   * added to a project (`to` it) or removed from one (`from` it), or a
   * skills folder loaded, by its path; a bookmark added or removed, by its
   * title, or several (`bookmarks`), by how many;
   * or a card's changes an agent made undone.
   */
  z.object({
    at: At,
    did: z.enum([
      "added",
      "archived",
      "cleared",
      "created",
      "forgotten",
      "loaded",
      "model changed",
      "moved",
      "opened",
      "put back",
      "removed",
      "renamed",
      "restored",
      "trashed",
      "turned off",
      "turned on",
      "unarchived",
      "undone",
    ]),
    from: z.string().optional(),
    id: z.string().optional(),
    kind: z.literal("change"),
    name: z.string(),
    thing: z.enum([
      "bookmark",
      "bookmarks",
      "browsing data",
      "chat",
      "extension",
      "folder",
      "memory",
      "project",
      "workspace",
    ]),
    to: z.string().optional(),
  }),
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
 * (`readPersonHistory` on the workspace's config), and the readers put them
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
