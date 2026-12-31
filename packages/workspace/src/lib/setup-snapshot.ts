import fs from "node:fs/promises";
import path from "node:path";

import { projectPrimaryFolders } from "./chat/projects";
import {
  INSTRUCTION_FILES,
  SETUP_KINDS,
  type SetupKind,
  type SetupTouch,
  WORKSPACE_INSTRUCTIONS,
} from "./setup-changes";
import {
  type FileStamp,
  filesUnder,
  fingerprintOf,
} from "./folder-fingerprint";
import { workspacePlaces } from "./workspace-places";

/**
 * What each item of the person's setup is right now: whether it is there (its
 * `SKILL.md` or memory file exists, or a project's record does) and a
 * fingerprint of the files it holds, a project's being its instructions
 * files in its own folder on this computer. Keyed `kind:name`, a project by
 * its id, and the workspace's own instructions, its top level's files read
 * the same way. An app is no file a program can change, so `instrument app` says
 * what it changed itself.
 *
 * Read from the disk rather than from anyone's account of a write, so it sees
 * what any program changed. It is cheap because these folders are small once
 * what a build or an install leaves in them is skipped: a `node_modules` in a
 * skill is thousands of files nobody wrote, and none of them is a change to
 * the skill worth telling anyone about.
 */
export type SetupSnapshot = Map<string, SetupItem>;

interface SetupItem {
  /** What the item's files hold (`folder-fingerprint.ts`). */
  fingerprint: string;
  kind: SetupKind;
  name: string;
  present: boolean;
  /** A skill's `SKILL.md`, where its contents could be read. */
  skillText?: string;
}

export async function snapshotSetup(
  /**
   * Each project's primary folder on this computer, by its id, where it was
   * read already (`projectPrimaryFolders`): the bash worker has no projects
   * store to read.
   */
  projectFolders?: ReadonlyMap<string, string>,
): Promise<SetupSnapshot> {
  const snapshot: SetupSnapshot = new Map();
  const add = (item: SetupItem) => {
    snapshot.set(`${item.kind}:${item.name}`, item);
  };
  await Promise.all([
    (async () => {
      const dir = SETUP_KINDS.skill.folder();
      // The marker's place inside a skill's folder.
      const marker = SETUP_KINDS.skill.marker("").slice(1);
      for (const entry of await entriesOf(dir)) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) {
          continue;
        }
        // Only the marker's contents count: the catalog reads it, so it is
        // on disk whenever a session's skills are first stamped, while a
        // skill's other files can sit in the cloud until something reads
        // them down, which would change the stamp of a skill nobody edited.
        const files = await filesUnder(path.join(dir, entry.name), {
          hashed: (file) => file === marker,
        });
        const stamp = files.find((file) => file.path === marker);
        const skillText =
          stamp && (await skillTextOf(path.join(dir, entry.name), stamp));
        add({
          fingerprint: fingerprintOf(files),
          kind: "skill",
          name: entry.name,
          present: stamp !== undefined,
          ...(skillText !== undefined && { skillText }),
        });
      }
    })(),
    (async () => {
      for (const [id, folder] of projectFolders ??
        (await projectPrimaryFolders())) {
        add({
          fingerprint: await instructionsFingerprint(folder),
          kind: "project",
          name: id,
          present: true,
        });
      }
    })(),
    (async () => {
      add({
        fingerprint: await instructionsFingerprint(workspacePlaces().rootDir),
        kind: "instructions",
        name: WORKSPACE_INSTRUCTIONS,
        present: true,
      });
    })(),
    (async () => {
      for (const file of await filesUnder(SETUP_KINDS.memory.folder(), {
        depth: 0,
      })) {
        const name = SETUP_KINDS.memory.itemOf(file.path);
        if (name !== undefined) {
          add({
            fingerprint: file.content,
            kind: "memory",
            name,
            present: true,
          });
        }
      }
    })(),
  ]);
  return snapshot;
}

/**
 * The items that differ between two snapshots, as touches: each with whether
 * it was there in the first. An item that was in neither is no change.
 */
export function setupTouchesBetween(
  before: SetupSnapshot,
  after: SetupSnapshot,
): SetupTouch[] {
  const touches: SetupTouch[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(key);
    const now = after.get(key);
    const item = now ?? was;
    if (!item || (!was?.present && !now?.present)) {
      continue;
    }
    if (
      was?.present !== now?.present ||
      was?.fingerprint !== now?.fingerprint
    ) {
      touches.push({
        existedBefore: was?.present ?? false,
        kind: item.kind,
        name: item.name,
        ...(was?.skillText !== undefined && { skillText: was.skillText }),
      });
    }
  }
  return touches;
}

/** Each skill's `SKILL.md` as last read, by the skill's folder, with the stamp it had. */
const SKILL_TEXTS = new Map<string, { stamp: string; text: string }>();

/**
 * A skill's `SKILL.md`, read once per stamp, so a snapshot where no skill
 * changed reads none. One stamped by its size and time alone (`filesUnder`),
 * large or only in the cloud, is not read.
 */
async function skillTextOf(
  folder: string,
  { content: stamp, path: marker }: FileStamp,
): Promise<string | undefined> {
  if (stamp.includes(":")) {
    return undefined;
  }
  const known = SKILL_TEXTS.get(folder);
  if (known?.stamp === stamp) {
    return known.text;
  }
  const file = path.join(folder, marker);
  // oxlint-disable-next-line studio/no-read-error-as-missing -- any failure means the text is unknown, which the card says nothing of
  const text = await fs.readFile(file, "utf8").catch(() => undefined);
  if (text !== undefined) {
    SKILL_TEXTS.set(folder, { stamp, text });
  }
  return text;
}

/**
 * What a folder's instructions files hold. The folder's other files are the
 * person's lasting ones, no change to the setup, and are not read.
 */
async function instructionsFingerprint(folder: string): Promise<string> {
  const files = await Promise.all(
    INSTRUCTION_FILES.map(async (name) => {
      const content = await fs
        .readFile(path.join(folder, name), "utf8")
        .catch(() => undefined);
      return content === undefined ? [] : [{ content, path: name }];
    }),
  );
  return fingerprintOf(files.flat());
}

async function entriesOf(dir: string) {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // A workspace with none of these yet has no folder.
    return [];
  }
}
