import {
  AGENT_TAB_CHANNEL,
  type AgentTabAnswer,
  type AgentTabAsk,
  type AgentTabTold,
} from "@/shared/window/agent-tab-ask";
import { WindowTabAnswerSchema } from "@instrument-org/workspace/electron";
import { ipcMain, type WebContents } from "electron";
import { z } from "zod";

/** A refusal first: every field of an answer is optional, so one would pass as an empty answer. */
const AnswerSchema = z.union([
  z.object({ refused: z.string() }),
  WindowTabAnswerSchema,
]);

let asked = 0;

/**
 * Has a window do or read what an agent asks of its tabs
 * (`shared/window/agent-tab-ask.ts`): what came of it, or undefined from a
 * window that has not said by the ask's deadline, or whose page is gone.
 * What the window has not begun by the end of the wait it never does, since
 * it is told the ask is taken back, and reads the deadline itself in case
 * that reaches it late. Rejects as soon as `signal` aborts, the ask taken
 * back the same way.
 */
export async function askWindowTabs(
  contents: WebContents,
  ask: Omit<AgentTabAsk, "id">,
  signal?: AbortSignal,
): Promise<AgentTabAnswer | undefined> {
  signal?.throwIfAborted();
  if (contents.isDestroyed()) {
    return undefined;
  }
  asked += 1;
  const id = `ask-${asked.toString()}`;
  const tell = (told: AgentTabTold) => {
    if (!contents.isDestroyed()) {
      contents.send(AGENT_TAB_CHANNEL.told, told);
    }
  };
  let settle: (answer: AgentTabAnswer | undefined) => void = () => {};
  let fail: (reason: unknown) => void = () => {};
  const answered = new Promise<AgentTabAnswer | undefined>(
    (resolve, reject) => {
      settle = resolve;
      fail = reject;
    },
  );
  const onAnswer = (
    { sender }: { sender: WebContents },
    of: unknown,
    said: unknown,
  ) => {
    if (sender.id === contents.id && of === id) {
      settle(AnswerSchema.safeParse(said).data);
    }
  };
  const onGone = () => {
    settle(undefined);
  };
  const onAbort = () => {
    tell({ withdrawn: id });
    fail(signal?.reason);
  };
  ipcMain.on(AGENT_TAB_CHANNEL.answer, onAnswer);
  contents.once("destroyed", onGone);
  contents.once("render-process-gone", onGone);
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(
    () => {
      tell({ withdrawn: id });
      settle(undefined);
    },
    Math.max(0, ask.deadline - Date.now()),
  );
  try {
    tell({ ...ask, id });
    return await answered;
  } finally {
    clearTimeout(timer);
    ipcMain.off(AGENT_TAB_CHANNEL.answer, onAnswer);
    contents.off("destroyed", onGone);
    contents.off("render-process-gone", onGone);
    signal?.removeEventListener("abort", onAbort);
  }
}
