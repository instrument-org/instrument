import type { InputEvent, WebContents } from "electron";

/**
 * Which of the input a guest hears is an agent's. An agent's press and a
 * person's reach main as the same event, so each is known by the call that
 * sends it: Electron raises an agent's `before-input-event` and
 * `before-mouse-event` inside that call. How lately an agent's command ran
 * says only that an event may be its.
 */

/** The guests a key of an agent's is being handed to. */
const keysGoingTo = new WeakSet<WebContents>();

/** The guests a mouse event of an agent's is being handed to, and whether main has heard it there yet. */
const mouseGoingTo = new WeakMap<WebContents, { heard: boolean }>();

/** The presses sent to each guest that main did not hear as they were sent, until each is answered. */
const unheardPresses = new WeakMap<WebContents, Set<symbol>>();

/** How long a press main has not heard is waited for where the page never answers it. */
const UNHEARD_PRESS_MS = 5000;

/** Runs a call that hands a guest keys of an agent's. */
export function sendingAgentKeys<T>(wc: WebContents, send: () => T): T {
  keysGoingTo.add(wc);
  try {
    return send();
  } finally {
    keysGoingTo.delete(wc);
  }
}

/** Whether the key a guest's `before-input-event` is raised for is an agent's. */
export function isAgentKey(wc: WebContents): boolean {
  return keysGoingTo.has(wc);
}

/**
 * Runs a call that hands a guest a mouse event of an agent's. A press main
 * does not hear inside the call may still come, so until the page answers it
 * every press there counts as the agent's: one of an agent's taken for the
 * person's lets its page open apps on their computer.
 */
export function sendingAgentMouse<T>(
  wc: WebContents,
  { press }: { press: boolean },
  send: () => Promise<T>,
): Promise<T> {
  const going = { heard: false };
  mouseGoingTo.set(wc, going);
  let answer: Promise<T>;
  try {
    answer = send();
  } finally {
    mouseGoingTo.delete(wc);
  }
  if (press && !going.heard) {
    waitForPress(wc, answer);
  }
  return answer;
}

/** Whether the mouse event a guest's `before-mouse-event` or `input-event` is raised for is an agent's. */
function isAgentMouse(wc: WebContents): boolean {
  const going = mouseGoingTo.get(wc);
  if (going) {
    going.heard = true;
    return true;
  }
  return (unheardPresses.get(wc)?.size ?? 0) > 0;
}

/**
 * Whether an input event in a guest is an agent's. `guarded` is whether an
 * agent's command holds the guest or lately did (`focus-guard.ts`), which
 * answers for touches and the wheel: Chromium makes some of their events
 * itself, outside any call.
 */
export function isAgentInput(
  wc: WebContents,
  type: InputEvent["type"],
  guarded: boolean,
): boolean {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Electron's own event list: only keys and mouse buttons are traced to an agent's call
  switch (type) {
    case "char":
    case "keyDown":
    case "keyUp":
    case "rawKeyDown":
      return isAgentKey(wc);
    case "mouseDown":
    case "mouseUp":
      return isAgentMouse(wc);
    default:
      return guarded;
  }
}

function waitForPress(wc: WebContents, answer: Promise<unknown>) {
  const press = Symbol("press");
  const waiting = unheardPresses.get(wc) ?? new Set();
  waiting.add(press);
  unheardPresses.set(wc, waiting);
  const done = () => {
    clearTimeout(timer);
    waiting.delete(press);
  };
  const timer = setTimeout(done, UNHEARD_PRESS_MS);
  answer.then(done, done);
}
