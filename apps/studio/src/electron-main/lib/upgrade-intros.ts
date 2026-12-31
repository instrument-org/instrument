// The upgrade introductions this computer still owes the person
// (`shared/upgrade-intros.ts`), kept in machine state by id.
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachineState } from "@/electron-main/stores/machine/state";
import {
  type DueUpgradeIntro,
  UPGRADE_INTROS,
  type UpgradeIntroId,
} from "@/shared/upgrade-intros";
import semver from "semver";

type IntroStates = Readonly<Record<string, "due" | "seen">>;

/**
 * The record after a launch whose version before it was `previous`: each
 * introduction for a version newer than that becomes due, unless it was
 * seen already. No earlier launch (a new install) or one this can't read
 * owes nothing.
 */
export function introsAfterLaunch({
  intros = UPGRADE_INTROS,
  previous,
  states,
}: {
  intros?: readonly { before: string; id: string }[];
  previous: string | undefined;
  states: IntroStates;
}): IntroStates {
  if (previous === undefined || !semver.valid(previous)) {
    return states;
  }
  const due = intros.filter(
    (intro) =>
      states[intro.id] === undefined && semver.lt(previous, intro.before),
  );
  if (due.length === 0) {
    return states;
  }
  return {
    ...states,
    ...Object.fromEntries(due.map((intro) => [intro.id, "due" as const])),
  };
}

/** Marks the introductions a launch from `previous` owes, before the launch records its own version. */
export function noteUpgradeIntros(previous: string | undefined): void {
  const store = getMachineState();
  const states = store.get("upgradeIntros") ?? {};
  const next = introsAfterLaunch({ previous, states });
  if (next !== states) {
    store.set("upgradeIntros", next);
  }
}

/** The last introduction Developer mode's command replayed this launch. */
let replayed: DueUpgradeIntro | undefined;

/**
 * Whether the workspace has a scheduled chat or run, as this launch has read
 * its chats; undefined until every one has been, since one still being read
 * may be the scheduled one.
 */
let hasScheduled: boolean | undefined;

/**
 * Notes whether anything is scheduled, once this launch knows and at every
 * change. Someone with a chat scheduled has no need of its introduction,
 * which counts as seen.
 */
export function noteScheduledForIntros(has: boolean): void {
  hasScheduled = has;
  const states = getMachineState().get("upgradeIntros") ?? {};
  if (
    has &&
    states["scheduled-chats"] === "due" &&
    replayed?.id !== "scheduled-chats"
  ) {
    setIntro("scheduled-chats", "seen");
  } else {
    publisher.publish("upgradeIntros.updated", null);
  }
}

/**
 * The introduction to show next: the one replayed, else the first still due
 * in the order they were added. Scheduled chats' waits for this launch to
 * know that nothing is scheduled.
 */
export function dueUpgradeIntro(): DueUpgradeIntro | null {
  const states = getMachineState().get("upgradeIntros") ?? {};
  if (replayed && states[replayed.id] === "due") {
    return replayed;
  }
  const intro = UPGRADE_INTROS.find((each) => states[each.id] === "due");
  if (intro?.id === "scheduled-chats" && hasScheduled !== false) {
    return null;
  }
  return intro ? { id: intro.id, replay: 0 } : null;
}

/** Whether a window took an introduction this launch, which shows one at most. */
let isClaimed = false;

/** Whether the asking window may show `id`; yes keeps every window from any other until the next launch. */
export function claimUpgradeIntro(id: UpgradeIntroId): boolean {
  if (isClaimed || dueUpgradeIntro()?.id !== id) {
    return false;
  }
  isClaimed = true;
  return true;
}

/**
 * Whether the asking window may show the Update memories chat's coach mark,
 * which keeps to one introduction a launch as the rest do. It comes after
 * every one an upgrade owes, scheduled chats' above all, since it is about
 * one of them.
 */
export function claimUpdateMemoriesIntro(): boolean {
  const states = getMachineState().get("upgradeIntros") ?? {};
  if (isClaimed || UPGRADE_INTROS.some(({ id }) => states[id] === "due")) {
    return false;
  }
  isClaimed = true;
  return true;
}

function setIntro(id: UpgradeIntroId, state: "due" | "seen"): void {
  const store = getMachineState();
  store.set("upgradeIntros", { ...store.get("upgradeIntros"), [id]: state });
  publisher.publish("upgradeIntros.updated", null);
}

/** The person went through `id`, which then never shows again. */
export function finishUpgradeIntro(id: UpgradeIntroId): void {
  setIntro(id, "seen");
}

/** Makes `id` due again and free for the window that asks first, for Developer mode's command. */
export function replayUpgradeIntro(id: UpgradeIntroId): void {
  isClaimed = false;
  replayed = { id, replay: (replayed?.replay ?? 0) + 1 };
  setIntro(id, "due");
}
