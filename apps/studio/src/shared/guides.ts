/**
 * Guides: local HTML pages that declare themselves a guide and, once the
 * person allows it, start chats beside themselves and show each step's
 * progress (`docs/architecture/guides.md`). The channels are kept free of
 * validators so the sandboxed guest preload can name them.
 */

/** The guest preload asks main, at document start, whether its page is a guide. */
export const GUIDE_BOOT_CHANNEL = "guide:boot";

/** A guide's call to main (`GuideCall`), answered with its result. */
export const GUIDE_CALL_CHANNEL = "guide:call";

/** Main to a guide's guest: its steps changed (`GuideSteps`). */
export const GUIDE_STEPS_CHANNEL = "guide:steps";

/** What main answers a guide's guest at boot: the guide, or null for any other page. */
export interface GuideBoot {
  id: string;
}

export type GuideCall =
  | { continues?: string; op: "start"; step: string; words: string }
  | { op: "open"; url: string }
  | { done: boolean; op: "check"; step: string }
  | { op: "steps" };

/**
 * Where a step stands: `working` while its chat runs, `waiting` while the
 * chat waits on the person, `done` once its chat finished or the person
 * marked it, `stopped` when its chat was stopped.
 */
export type GuideStepStatus =
  | "done"
  | "not-started"
  | "stopped"
  | "waiting"
  | "working";

export interface GuideStep {
  chat?: string;
  status: GuideStepStatus;
}

export type GuideSteps = Record<string, GuideStep>;

/** What a guide keeps of each step in the synced store, keyed by the guide's id. */
export interface GuideProgress {
  steps: Record<string, { chat?: string; checked?: boolean }>;
}

/** The JSON block that makes a page a guide. */
const DECLARATION =
  /<script\b[^>]*\bid=["']instrument-page["'][^>]*>([\s\S]*?)<\/script>/i;

/**
 * The guide a page's HTML declares, `{"kind": "guide", "id": …}` in its
 * `instrument-page` block, or null.
 */
export function guideDeclaredIn(html: string): GuideBoot | null {
  const block = DECLARATION.exec(html)?.[1];
  if (block === undefined) {
    return null;
  }
  let declared: unknown;
  try {
    declared = JSON.parse(block);
  } catch {
    return null;
  }
  if (
    typeof declared !== "object" ||
    declared === null ||
    !("kind" in declared) ||
    declared.kind !== "guide" ||
    !("id" in declared) ||
    typeof declared.id !== "string" ||
    !/^[\w.-]{1,100}$/.test(declared.id)
  ) {
    return null;
  }
  return { id: declared.id };
}
