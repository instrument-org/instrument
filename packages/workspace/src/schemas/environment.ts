import { z } from "zod";

/**
 * The facts about the computer a session runs on that its model is told.
 * The session's baseline records them as it is written, and a note on a later
 * message tells the ones that changed (another computer, an OS update, a new
 * time zone, a moved folder). Compared as values, so a build that words them
 * differently has nothing new to tell. Folders are in the shell's spelling,
 * as the agent writes them.
 */
export const EnvironmentSchema = z.object({
  /**
   * What this computer's shell has beyond the bash tool's list, as
   * `computerCommandsText` words it; empty for nothing. Absent on a baseline
   * written before it was told, which the next note then tells.
   */
  commands: z.string().optional(),
  /** The computer's name and its OS, as `getSystemInfo` names them. */
  computer: z.string(),
  homeFolder: z.string(),
  /**
   * The image model Settings names and the options `generate_image` takes for
   * it, as `imageOptionsText` words them. Absent on a baseline written before
   * it was told.
   */
  imageOptions: z.string().optional(),
  /**
   * What the model is told about macOS's Local Network setting, as
   * `localNetworkText` words it: a line while the app is turned off there,
   * empty otherwise. Absent on a baseline written before it was told, which
   * counts as empty.
   */
  localNetwork: z.string().optional(),
  /** The user's Files folder, where finished work goes, behind `$INSTRUMENT_FILES`. */
  outputFolder: z.string(),
  /** `process.platform`, which decides the shell guidance a computer gets. */
  platform: z.string(),
  /**
   * The country the computer's region setting names, by its two-letter code;
   * empty when it names none or is not shared. Absent on a baseline written before it was
   * told, which counts as empty.
   */
  region: z.string().optional(),
  /**
   * What syncs the workspace's folder, and the person's other computers that
   * have it, as `syncedFolderText` words it; empty for a folder no service
   * syncs or no other device uses. Absent on a baseline written before it was
   * told, which counts as empty.
   */
  syncedFolder: z.string().optional(),
  timeZone: z.string(),
  /**
   * The video model Settings names and the options `generate_video` takes for
   * it, as `videoOptionsText` words them. Absent on a baseline written before
   * it was told.
   */
  videoOptions: z.string().optional(),
  /**
   * What the model is told about writing Windows' registry, as
   * `windowsRegistryText` words it: a sentence where the sandbox holds the
   * programs it runs, empty otherwise. Absent on a baseline written before it
   * was told, which counts as empty.
   */
  windowsRegistry: z.string().optional(),
  /** The workspace's own skills, behind `$INSTRUMENT_WORKSPACE_SKILLS`. */
  workspaceSkillsFolder: z.string(),
});

export type Environment = z.output<typeof EnvironmentSchema>;

/** The facts that changed, each at its new value. */
export const EnvironmentChangeSchema = EnvironmentSchema.partial();

export type EnvironmentChange = z.output<typeof EnvironmentChangeSchema>;
