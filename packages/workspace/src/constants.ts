export const REGISTRY_FOLDER_NAMES = {
  /** Site guides: skills for one website each, found by the page's host (`site-guides.ts`). */
  sites: "sites",
  skills: "skills",
} as const;

/**
 * What the browsers keep in the workspace's machine folder, under `browser/`:
 * one of each for the workspace rather than one per chat, since neither holds
 * anything a chat put there.
 */
export const BROWSER_FOLDER_NAMES = {
  // agent-browser's `$HOME`: its managed config and the provider plugin
  // (getAgentBrowserHomeDir).
  agentHome: "agent-browser-home",
  // The in-app browser's Chromium profile (`browserSessionDir` in Studio's main process).
  session: "browser-session",
} as const;

export const CHAT_FOLDER_NAMES = {
  attachments: "attachments",
  downloads: "downloads",
  screenshots: "screenshots",
  // Subprocess temp dir (TMPDIR/TEMP/TMP), inside the chat's folder so tempfile spill
  // and mktemp scratch land here instead of the host temp dir. Dot-prefixed
  // because what accumulates is interpreter caches rather than anything the
  // user would recognize, and the file index excludes it on that basis.
  tmp: ".tmp",
  // Dot-prefixed (see bash.ts): the agent is handed spill-file paths and must
  // read them, but the logs are noise for the user so they stay out of the
  // browsable file index.
  toolOutput: ".tool-output",
} as const;

/**
 * The variables the agent's shell sets, naming the folders it works with:
 * its chat's work folder, where every command starts;
 * the user's Files folder, where finished work goes; the folder of the
 * project the chat is filed under, when it is; the folder of the skill it
 * loaded last, where that skill's scripts run from; and the workspace's own
 * writable skills; and every chat's records, read-only. Every program the shell starts sees them too. The system
 * prompt names folders by these, never by path, so it reads the same on
 * every computer. A file the person sent is read where they keep it, so no
 * variable names a folder of copies.
 */
export const FOLDER_VARIABLES = {
  chats: "INSTRUMENT_CHATS",
  files: "INSTRUMENT_FILES",
  project: "INSTRUMENT_PROJECT",
  skill: "INSTRUMENT_SKILL_DIR",
  work: "INSTRUMENT_WORK",
  workspaceSkills: "INSTRUMENT_WORKSPACE_SKILLS",
} as const;
/**
 * The variable the agent's shell sets to its chat's id, so a command that
 * names a chat (`instrument chats project`) can name this one.
 */
export const CHAT_VARIABLE = "INSTRUMENT_CHAT";
export const TASKS_DIR_NAME = "tasks";
// A chat's SQLite store, every session in it, in its record folder.
export const CHAT_DB_FILE_NAME = "chat.db";
// The notes the agent keeps for whoever carries a session on after its
// context runs out: a folder in the chat's record folder, one file per
// session per device (handoffNotesPath).
export const HANDOFF_NOTES_FOLDER_NAME = "notes";
// Where a chat's notes were, one file for every session in it, before each
// session kept its own: read for the chat's own session until it writes its
// own (legacyHandoffNotesPath).
export const HANDOFF_NOTES_FILE_NAME = "handoff-notes.md";

/**
 * A draft in its folder (`.instrument/drafts/<date>/`): its front matter says
 * which draft it is and, for a reply, which chat it goes into, and the body
 * is the person's own words. Capitalized like the one file that says what a
 * folder is in each of the key folders. A folder may hold more than one,
 * since two devices can each write a draft on the same day offline, so the
 * name is matched as a prefix (`DRAFT 2.md`, a sync engine's conflict copy)
 * rather than exactly.
 */
export const DRAFT_FILE_NAME = "DRAFT.md";

/**
 * Where a new project's folder is suggested, at the workspace's top level,
 * named for the project. A folder made here is no project on its own: a
 * project is its record (`lib/chat/project-records.ts`). Here rather than
 * beside the file's own reader (`lib/chat/project-file.ts`, which re-exports
 * it) because the note naming the file to the model is drawn in the app too,
 * and depends on nothing else.
 */
export const PROJECTS_FOLDER_NAME = "Projects";
/**
 * A project's file in its folder: the standing instructions every chat under
 * it is read with, under optional front matter. Named as coding agents name
 * the instructions for a folder, so another agent opened in a project's
 * folder reads the same instructions. A project folder without one is a
 * project with no instructions yet.
 */
export const PROJECT_FILE_NAME = "AGENTS.md";

/**
 * The instructions file Claude Code reads, read in place of
 * {@link PROJECT_FILE_NAME} in a folder that has no `AGENTS.md`, and never
 * written by the app.
 */
export const CLAUDE_FILE_NAME = "CLAUDE.md";

/**
 * The hidden file in a project's folder that names the project's id, one
 * line, so the id goes wherever the folder goes: a rename in a file manager,
 * or the folder syncing to another computer ahead of the projects store.
 */
export const PROJECT_ID_FILE_NAME = ".instrument-project";

/**
 * Where the person's memories are, at the workspace's top level: one
 * Markdown file per memory, which they read and edit in a file manager like
 * any other file. One of the five folders a person opens, and the one with no
 * file saying what it is: a memory is a file rather than a folder.
 */
export const MEMORY_FOLDER_NAME = "Memory";

/**
 * The workspace's own skills, at its top level: a folder per skill, each
 * with the `SKILL.md` that says what it is. One of the five folders a person
 * opens, and the only one the agent writes into as part of its work, since
 * a chat can leave a skill behind for the chats after it.
 */
export const SKILLS_FOLDER_NAME = "Skills";

/**
 * Where the work agents made for the person is kept, at the top of their
 * Instrument folder: a folder per piece of work, named for it.
 */
export const FILES_FOLDER_NAME = "Files";

/**
 * The key folders a person opens, at the workspace's top level, in the order
 * they are listed to a reader. Collected so that something which has to treat
 * them as a set -- the notice for one the person deleted, say -- cannot miss
 * one that is added later.
 */
export const KEY_FOLDER_NAMES = [
  FILES_FOLDER_NAME,
  PROJECTS_FOLDER_NAME,
  MEMORY_FOLDER_NAME,
  SKILLS_FOLDER_NAME,
] as const;

export type KeyFolderName = (typeof KEY_FOLDER_NAMES)[number];

/**
 * Info string of the fenced block an agent writes to show the user a set of
 * files: one workspace path per line. Shared because it is a contract between
 * the prompt that teaches it and the renderer that draws it, and a fence
 * language the renderer does not know renders as a code block.
 */
export const AGENT_FILES_LANGUAGE = "files";

/**
 * Info string of the fenced block an agent writes to hand the user words they
 * will send as their own: an email, a text, a post. The same front matter and
 * body make a Markdown file a message, so a fence and a file draw one card.
 */
export const AGENT_MESSAGE_LANGUAGE = "message";

/**
 * Info string of the fenced block an agent writes to lay out dated things in
 * order: one `date: what happened` per line.
 */
export const AGENT_TIMELINE_LANGUAGE = "timeline";

/**
 * Info string of the fenced block an agent writes to compare the options the
 * user is choosing between: a table, one row per option, under a `pick:` line.
 */
export const AGENT_OPTIONS_LANGUAGE = "options";

/**
 * Info string of the fenced block an agent writes when the user has the say on
 * each of several things it would do the same to: a task list under a `title:`
 * and a `button:` line, which they answer by ticking and pressing it.
 */
export const AGENT_DECIDE_LANGUAGE = "decide";

/**
 * Info string of the fenced block an agent writes to chart numbers over time
 * or the parts of a total: a table under `type:`, `unit:` and `highlight:`.
 */
export const AGENT_CHART_LANGUAGE = "chart";

/**
 * Info string of the fenced block an agent writes for the few figures the
 * user came for: one `Label: value` per line.
 */
export const AGENT_NUMBERS_LANGUAGE = "numbers";

/**
 * Info string of the fenced block an agent writes for a set of colors: one
 * `Name: color` per line, or `Name: text color on background` for a pair
 * whose contrast the app works out.
 */
export const AGENT_PALETTE_LANGUAGE = "palette";

/**
 * Info string of the fenced block a task started by the chat ends its turn
 * with when it cannot go on without something from the user or the chat: one
 * need per line, `<kind>: <what, and what for>`. A contract between the task's
 * prompt and the wake note that reads it.
 */
export const AGENT_NEEDS_LANGUAGE = "needs";

export const TOOL_ACTIVITY_PARAM_NAME = "activity";

export const TOOL_EXPLANATION_PARAM_NAME = "explanation";

/**
 * What a tool call reads when the app closed while it ran: written by the quit
 * on a task's call it cut off, and by the next launch's sweep on any call a
 * process left in flight. Matched by what reads a call as cut off rather than
 * failed.
 */
export const INTERRUPTED_TOOL_CALL_ERROR_TEXT =
  "This action was interrupted when the app closed. It may have finished anyway, so check before doing it again.";

/**
 * What a tool call reads when a run of the workspace's host process ended
 * while it ran and the app stayed open: written by the next run's sweep on
 * a call this launch left in flight. Read as cut off, as the line above is;
 * an earlier build, which knows only that line, reads it as a failed call
 * with these words.
 */
export const RESTARTED_TOOL_CALL_ERROR_TEXT =
  "This action was interrupted when Instrument ran into a problem. It may have finished anyway, so check before doing it again.";

/**
 * Whether a call's error says the process running it ended on it: the app
 * closing, in these words or in the first sentence alone, which is all an
 * earlier build wrote, or chats restarting.
 */
export function isInterruptedByClosing(errorText: string | undefined) {
  return (
    errorText?.startsWith(
      "This action was interrupted when the app closed.",
    ) === true || errorText === RESTARTED_TOOL_CALL_ERROR_TEXT
  );
}

/** Whether a call's error says chats restarting ended it (`RESTARTED_TOOL_CALL_ERROR_TEXT`). */
export function isInterruptedByRestart(errorText: string | undefined) {
  return errorText === RESTARTED_TOOL_CALL_ERROR_TEXT;
}

/**
 * What a tool call reads when the reply it belonged to ended before its
 * input had finished arriving: an error, an abort, or the person's Stop
 * caught it mid-word, so it never ran. The app was there throughout, which
 * is the whole difference from the line above.
 */
export const CUT_OFF_TOOL_CALL_ERROR_TEXT =
  "This action was cut off before it could run.";

/**
 * What a tool call reads when the user's Stop, or the chat's `instrument task stop` on
 * a task, ended it. Matched by what reads the chat's turn as stopped by the
 * user rather than finished. The person reads it; the model reads words of
 * its own in its place (`SessionMessage.toUIMessages`).
 */
export const STOPPED_TOOL_CALL_ERROR_TEXT = "This action was stopped by you.";

/**
 * The words on a call cut off by a newer message: the user's in a chat, or
 * the chat's to its task (`instrument task send --now`).
 */
export const SUPERSEDED_TOOL_CALL_ERROR_TEXT =
  "This action was interrupted by a newer message, and may not have finished.";

/** What a tool call reads when it ran past the time its tool gives it. */
export const TIMED_OUT_TOOL_CALL_ERROR_TEXT =
  "This action was stopped because it took too long.";

/**
 * What a chat is called until it is named: its session's title, and its
 * settings' name, until the first exchange retitles it.
 */
export const UNTITLED_CHAT_TITLE = "Untitled chat";
