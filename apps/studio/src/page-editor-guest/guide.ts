import {
  GUIDE_BOOT_CHANNEL,
  GUIDE_CALL_CHANNEL,
  GUIDE_STEPS_CHANNEL,
  type GuideBoot,
  type GuideCall,
  type GuideSteps,
} from "@/shared/guides";
import { contextBridge, ipcRenderer } from "electron";

/**
 * Gives a local page that declares itself a guide `window.instrument.guide`,
 * asked of main before the page's first script, so the guide's own script
 * finds it there. Main reads the declaration from the file on disk and
 * decides every call. `start` writes a step's request into the box of a
 * chat beside the guide, for the person to send; `reset` clears every
 * step's progress, and `restore` puts it back.
 */
export function offerGuide() {
  if (location.protocol !== "file:") {
    return;
  }
  let guide: GuideBoot | null = null;
  try {
    // oxlint-disable-next-line no-restricted-properties -- asked before the page's first script, so the guide's script finds the object
    guide = ipcRenderer.sendSync(GUIDE_BOOT_CHANNEL) as GuideBoot | null;
  } catch {
    return;
  }
  if (!guide) {
    return;
  }
  const listeners = new Set<(steps: GuideSteps) => void>();
  ipcRenderer.on(GUIDE_STEPS_CHANNEL, (_event, steps: GuideSteps) => {
    for (const listener of listeners) {
      listener(steps);
    }
  });
  const call = (request: GuideCall): Promise<unknown> =>
    ipcRenderer.invoke(GUIDE_CALL_CHANNEL, request);
  contextBridge.exposeInMainWorld("instrument", {
    guide: {
      changedAt: () => call({ op: "changedAt" }),
      check: (step: string, done: boolean) =>
        call({ done: done !== false, op: "check", step: String(step) }),
      id: guide.id,
      on: (event: string, listener: (steps: GuideSteps) => void) => {
        if (event !== "steps" || typeof listener !== "function") {
          return () => {};
        }
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      reset: () => call({ op: "reset" }),
      restore: () => call({ op: "restore" }),
      start: (
        step: string,
        words: string,
        options?: { choice?: string; continues?: string; title?: string },
      ) =>
        call({
          ...(typeof options?.choice === "string"
            ? { choice: options.choice }
            : {}),
          ...(typeof options?.continues === "string"
            ? { continues: options.continues }
            : {}),
          op: "start",
          step: String(step),
          ...(typeof options?.title === "string"
            ? { title: options.title }
            : {}),
          words: String(words),
        }),
      steps: () => call({ op: "steps" }),
    },
  });
}
