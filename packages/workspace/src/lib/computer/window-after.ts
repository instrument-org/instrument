import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import { COMPUTER_COMMAND } from "../../model-text/commands/computer-command";

/**
 * The window a bash call ends with when its `instrument computer` actions left
 * it changed and nothing after them read it: the snapshot the model would
 * otherwise spend its next step asking for, as `Page after` is for the
 * browser.
 */
export const WindowAfterSchema = z.object({
  /** The action the window is after, which the note names. */
  after: z.string(),
  /** Lines of the tree left out to keep the attachment bounded. */
  omittedLines: z.number().int().optional(),
  /** Why the window couldn't be read, where it couldn't: closed, or gone busy. */
  failed: z.string().optional(),
  text: z.string(),
  /** The window's id and title, which the tree's lines never name. */
  window: z.string().optional(),
});

export type WindowAfter = z.output<typeof WindowAfterSchema>;

/** A window read for the follow-up: its tree as text, and which window it is. */
type ReadWindow = (
  signal: AbortSignal,
) => Promise<{ text: string; window?: string }>;

/** Longest the follow-up's snapshot may take, past which the call returns without it. */
const FOLLOW_UP_TIMEOUT_MS = 15_000;

/**
 * Characters of the tree the follow-up carries, as the browser's does: a window
 * with more gets its head and a note saying how to read the rest.
 */
const TREE_CHAR_BUDGET = 10_000;

export class WindowFollowUp {
  /** The last action since the window was last read, which the snapshot is after. */
  #pending: { after: string; read: ReadWindow } | undefined;

  noteAction(after: string, read: ReadWindow) {
    this.#pending = { after, read };
  }

  /** A snapshot or screenshot the call took itself, after which there's nothing to attach. */
  noteRead() {
    this.#pending = undefined;
  }

  /** Reads the window if an action left it unread, once. */
  async take(signal: AbortSignal): Promise<WindowAfter | undefined> {
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending === undefined) {
      return undefined;
    }
    try {
      const read = await pending.read(
        AbortSignal.any([signal, AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS)]),
      );
      const lines = read.text.split("\n");
      const kept = withinBudget(lines, TREE_CHAR_BUDGET);
      return {
        after: pending.after,
        ...(kept.length < lines.length
          ? { omittedLines: lines.length - kept.length }
          : {}),
        text: kept.join("\n"),
        ...(read.window === undefined ? {} : { window: read.window }),
      };
    } catch (error) {
      if (signal.aborted) {
        return undefined;
      }
      // The action itself went through; a window that can't be read now is
      // news too, since a click that closed it is the usual reason.
      return {
        after: pending.after,
        failed: error instanceof Error ? error.message : String(error),
        text: "",
      };
    }
  }
}

/** The leading lines that fit in `budget` characters. */
function withinBudget(lines: readonly string[], budget: number): string[] {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > budget) {
      break;
    }
    kept.push(line);
    used += line.length + 1;
  }
  return kept;
}

const storage = new AsyncLocalStorage<WindowFollowUp>();

/**
 * Runs a bash call with a follow-up its `instrument computer` commands report
 * to, found on whichever thread the interpreter calls them from.
 */
export function withWindowFollowUp<T>(
  followUp: WindowFollowUp,
  run: () => Promise<T>,
): Promise<T> {
  return storage.run(followUp, run);
}

export function currentWindowFollowUp(): WindowFollowUp | undefined {
  return storage.getStore();
}

/** The follow-up as the model reads it, after the call's own output. */
export function windowAfterText(windowAfter: WindowAfter): string {
  const head = `Window after \`${windowAfter.after}\`${windowAfter.window === undefined ? "" : ` (${windowAfter.window})`}, read for you`;
  if (windowAfter.failed !== undefined) {
    return `${head}: it couldn't be read. ${windowAfter.failed}`;
  }
  const omitted =
    windowAfter.omittedLines === undefined
      ? ""
      : `\n${String(windowAfter.omittedLines)} more lines are not shown. \`${COMPUTER_COMMAND.name} snapshot\` with --skeleton, then --root on a part of it, reads the rest.`;
  return [
    `${head}. Act on these refs directly instead of taking another snapshot.`,
    windowAfter.text + omitted,
  ].join("\n");
}
