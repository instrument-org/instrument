// The upgrade introductions this computer still owes the person
// (`shared/upgrade-intros.ts`), kept in machine state by id.
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachineState } from "@/electron-main/stores/machine/state";
import { UPGRADE_INTROS, type UpgradeIntroId } from "@/shared/upgrade-intros";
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

/** The first introduction still due, in the order they were added. */
export function dueUpgradeIntro(): null | UpgradeIntroId {
  const states = getMachineState().get("upgradeIntros") ?? {};
  return UPGRADE_INTROS.find((intro) => states[intro.id] === "due")?.id ?? null;
}

/** The introductions a window took this launch, so a second window doesn't show one again. */
const claimed = new Set<string>();

/** Whether the asking window may show `id`; yes keeps every other window from it until the next launch. */
export function claimUpgradeIntro(id: UpgradeIntroId): boolean {
  if (claimed.has(id) || dueUpgradeIntro() !== id) {
    return false;
  }
  claimed.add(id);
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
  claimed.delete(id);
  setIntro(id, "due");
}
