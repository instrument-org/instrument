import { z } from "zod";

/**
 * The tab groups a computer has open, written whole into its own
 * `.instrument/devices/<device>/tab-groups.json` so the workspace's other
 * computers can list them and open a copy, the way a browser lists the tabs
 * open on a person's other devices. Derived from the computer's own kept
 * tab groups and never read back by it; one writer per file, as everything
 * in the devices folder has.
 */
export { TAB_GROUPS_FILE_NAME } from "@instrument-org/shared";

/** The file's shape, which a reader checks before it reads the groups. */
export const TAB_GROUPS_FILE_FORMAT = 1;

/** A tab as another computer opens it: a page at its address, or a screen of the app at its route. */
const FileTabSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("page"),
    title: z.string().optional(),
    url: z.string(),
  }),
  z.object({ href: z.string(), kind: z.literal("screen") }),
]);

export type FileTab = z.output<typeof FileTabSchema>;

const FileSideSchema = z.object({
  tabs: z.array(FileTabSchema).min(1),
  /** The tab up on the side, by its place among `tabs`. */
  up: z.number().int().nonnegative(),
});

const FileGroupSchema = z.object({
  /** The group's id on the computer that has it open. */
  id: z.string(),
  name: z.string().optional(),
  pinned: z.boolean().optional(),
  /** The project it is in, by the project's id, which every computer shares. */
  project: z.string().optional(),
  /** The left side first, and a second only while a tab stands on the right. */
  sides: z.array(FileSideSchema).min(1),
});

export type FileGroup = z.output<typeof FileGroupSchema>;

export const TabGroupsFileSchema = z.object({
  device: z.string(),
  format: z.literal(TAB_GROUPS_FILE_FORMAT),
  groups: z.array(FileGroupSchema),
  writtenAt: z.string(),
});

export type TabGroupsFile = z.output<typeof TabGroupsFileSchema>;

/** Another computer's open tab groups, as History lists them. */
export interface ComputerTabGroups {
  device: string;
  groups: FileGroup[];
  /** The computer's own name, from its `device.json`; none while that has yet to sync. */
  name: string | undefined;
  /** When the computer last wrote its list, in ms. */
  writtenAt: number;
}
