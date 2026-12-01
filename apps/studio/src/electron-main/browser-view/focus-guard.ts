import { type BrowserTargetId } from "@instrument-org/workspace/electron";

// Tail after a guarded command acknowledges during which guest focus changes
// are still attributed to the agent: Chromium can deliver the focus transfer
// just after the CDP acknowledgement. It is also how long agent activity has
// to stay quiet before the host gets the caret back, so a click-then-type
// burst is treated as one stretch of agent work rather than two.
const COMMAND_TAIL_MS = 500;

// The subset whose focus transfer is incidental to what the agent asked for,
// and is therefore rejected on the user's behalf: a load that pulls focus out
// of whatever they were typing in is never what they wanted, and neither is a
// click or tap in a page they may not even be looking at.
//
// A pointer press focuses the guest's WebContents in the browser process
// however it is sent (CDP or `sendInputEvent` alike), so the press is let
// through and host focus is handed back as soon as it acknowledges. The page
// keeps believing it has focus because the manager turns on CDP focus
// emulation for every guest an agent drives, so a menu the press opened stays
// open for the snapshot after it, and the clicked field keeps its caret for
// focus-free typing (`keyboard-without-focus.ts`).
//
// Keyboard `Input.*` is absent: the typing that cannot go focus-free (a chord,
// IME) has to hold the guest's focus for the keys to reach it, and that focus
// is handed back once the agent goes quiet (see `armCommand`).
export function bouncesGuestFocus(method: string): boolean {
  return (
    method === "DOM.focus" ||
    method === "Input.dispatchMouseEvent" ||
    method === "Input.dispatchTouchEvent" ||
    method === "Page.bringToFront" ||
    method === "Page.navigate" ||
    method === "Page.navigateToHistoryEntry" ||
    method === "Page.reload"
  );
}

/**
 * Tracks when agent CDP activity, rather than the user, is driving a guest so
 * guest focus gained during that window can be bounced back to where the
 * person had the keyboard: the host renderer or another guest, such as a file
 * they are reading. Pure state machine: the caller supplies `restoreHostFocus`
 * (which asks the window hosting the guest, focused or not, to put the
 * keyboard back where the person last had it) and reports
 * command/navigation/focus events into it.
 */
export function createFocusGuard({
  restoreHostFocus,
}: {
  restoreHostFocus: (targetId: BrowserTargetId) => void;
}) {
  // Where the person last put the keyboard: the host renderer (Studio UI) or
  // a guest they took. Unlike guest WebContents focus, this remains reliable
  // when CDP input crosses processes. A guarded command on any other guest
  // hands the keyboard back.
  let personHolds: "host" | BrowserTargetId | undefined;

  function personHoldsElsewhere(targetId: BrowserTargetId) {
    return personHolds !== undefined && personHolds !== targetId;
  }
  // Generation per target while any agent CDP command is active. A short tail
  // covers focus changes delivered just after the command acknowledgement.
  const commandGuards = new Map<BrowserTargetId, number>();
  // Generation per target while a command whose focus transfer we reject is
  // active. A subset of `commandGuards`, tracked separately so an ordinary
  // input command does not start rejecting focus the agent needs.
  const bounceGuards = new Map<BrowserTargetId, number>();
  // A load started by guarded automation can transfer guest focus after the
  // initiating CDP command has acknowledged, so retain host ownership until
  // that load settles.
  const navigationGuards = new Set<BrowserTargetId>();

  function isGuarded(targetId: BrowserTargetId) {
    return commandGuards.has(targetId) || navigationGuards.has(targetId);
  }

  function rejectsGuestFocus(targetId: BrowserTargetId) {
    return bounceGuards.has(targetId) || navigationGuards.has(targetId);
  }

  return {
    // Guard a command for its duration; returns a settle function for the
    // command's acknowledgement. `bounces` marks a command whose focus
    // transfer is rejected outright, which also restores host focus as soon as
    // it acknowledges. Every guarded command restores host focus once the
    // target has been quiet for the tail, so the caret returns after a burst
    // of agent input without interrupting the burst itself. `hostFocused`
    // seeds the claim while the window has reported none: the host's
    // WebContents reads as focused while a page in it has the keyboard too,
    // so it cannot tell the host from a page the person is typing in. After
    // that the renderer's reports keep it: its focusin RPC (claimHost) and a
    // page's focus (personTookGuest).
    armCommand(
      targetId: BrowserTargetId,
      hostFocused: boolean,
      bounces: boolean,
    ) {
      if (hostFocused && personHolds === undefined) {
        personHolds = "host";
      }
      const generation = (commandGuards.get(targetId) ?? 0) + 1;
      commandGuards.set(targetId, generation);
      let bounceGeneration: number | undefined;
      if (bounces) {
        bounceGeneration = (bounceGuards.get(targetId) ?? 0) + 1;
        bounceGuards.set(targetId, bounceGeneration);
      }
      return () => {
        if (bounces && personHoldsElsewhere(targetId)) {
          restoreHostFocus(targetId);
        }
        setTimeout(() => {
          if (commandGuards.get(targetId) === generation) {
            commandGuards.delete(targetId);
          }
          if (
            bounceGeneration !== undefined &&
            bounceGuards.get(targetId) === bounceGeneration
          ) {
            bounceGuards.delete(targetId);
          }
          if (!isGuarded(targetId) && personHoldsElsewhere(targetId)) {
            restoreHostFocus(targetId);
          }
        }, COMMAND_TAIL_MS);
      };
    },
    // The renderer reported DOM focus on a guest's `<webview>`. While a
    // focus-rejecting command or its follow-on load owns the window, refuse it
    // and return true; the caller must then not record the guest as focused.
    bounceGuestFocus(targetId: BrowserTargetId): boolean {
      if (personHoldsElsewhere(targetId) && rejectsGuestFocus(targetId)) {
        restoreHostFocus(targetId);
        return true;
      }
      return false;
    },
    // Typing that cannot go focus-free hands the guest focus on purpose; a
    // click's tail just before it must not bounce that focus straight back.
    allowGuestFocus(targetId: BrowserTargetId) {
      bounceGuards.delete(targetId);
    },
    claimHost() {
      personHolds = "host";
    },
    forgetTarget(targetId: BrowserTargetId) {
      bounceGuards.delete(targetId);
      commandGuards.delete(targetId);
      navigationGuards.delete(targetId);
    },
    // Whether agent CDP activity (a command or its follow-on navigation, plus
    // the settle tail) currently owns this guest rather than the user. Lets
    // callers attribute a side effect -- e.g. a window.open -- to the agent vs.
    // the user, and keeps a guest focused by the agent's own click from being
    // recorded as the user taking over.
    isGuarded,
    // Guest WebContents gained Chromium focus. While a focus-rejecting command
    // holds this is the steal itself landing (possibly after a settle already
    // restored), so bounce it again.
    onGuestFocus(targetId: BrowserTargetId) {
      if (personHoldsElsewhere(targetId) && rejectsGuestFocus(targetId)) {
        restoreHostFocus(targetId);
      }
    },
    // A guarded load reached a paint/parse milestone; each is a chance the
    // focus transfer just landed, so re-restore while the guard holds.
    onLoadProgress(targetId: BrowserTargetId) {
      if (personHoldsElsewhere(targetId) && navigationGuards.has(targetId)) {
        restoreHostFocus(targetId);
      }
    },
    onLoadSettled(targetId: BrowserTargetId) {
      if (personHoldsElsewhere(targetId) && navigationGuards.has(targetId)) {
        restoreHostFocus(targetId);
      }
      navigationGuards.delete(targetId);
    },
    // A real main-frame navigation started while a command guard was active:
    // attribute the load (and any focus transfer it causes) to the agent. Any
    // agent command counts, including the click that followed a link, because
    // the load is what moves focus and the user did not ask for it either way.
    onNavigationStart(targetId: BrowserTargetId) {
      if (commandGuards.has(targetId)) {
        navigationGuards.add(targetId);
      }
    },
    // Whether the person last put the keyboard somewhere other than this
    // guest: the host or another page.
    personHoldsElsewhere,
    // The person took this guest's keyboard (no agent command held it).
    personTookGuest(targetId: BrowserTargetId) {
      personHolds = targetId;
    },
    // Whether a guest holding the keyboard has it for an agent's command, to
    // be handed back: every path that restores focus needs the person to hold
    // the keyboard somewhere else and a guard on the target.
    returnsKeyboard(targetId: BrowserTargetId): boolean {
      return personHoldsElsewhere(targetId) && isGuarded(targetId);
    },
  };
}

// CDP methods that mean the agent, rather than the user, is currently driving
// a guest. Everything else the bridge relays (screenshots, Runtime.evaluate,
// accessibility reads, screencast frame acks) is pure observation, so counting
// those would leave a guest permanently agent-owned while a recording session
// acks frames at the capture rate.
export function isAgentDrivenCommand(method: string): boolean {
  return method.startsWith("Input.") || bouncesGuestFocus(method);
}
